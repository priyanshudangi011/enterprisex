import { expect, test, type APIResponse, type Page } from '@playwright/test';

const PW = process.env.SEED_DEFAULT_PASSWORD || 'EnterpriseX!2026';
const apiBase = process.env.E2E_API_BASE_URL || 'http://localhost:4080/api/v1';

async function signIn(page: Page, email: string, workspace: string) {
  await page.goto('/login');
  await page.getByLabel('Work Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/workspace/${workspace}$`));
}

function posted(page: Page, path: string) {
  return page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1${path}` && response.request().method() === 'POST',
  );
}

async function browserAuth(page: Page) {
  const token = await page.evaluate(() => sessionStorage.getItem('ex_access_token'));
  expect(token).toBeTruthy();
  return { Authorization: `Bearer ${token}` };
}

async function responseData(response: Pick<APIResponse, 'status' | 'text' | 'json'>, status: number) {
  expect(response.status(), await response.text()).toBe(status);
  return (await response.json()).data;
}

test.describe('EnterpriseX Six-Role & Public E2E', () => {
  test('renders premium landing page and navigates to login', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Engineered for Integrity')).toBeVisible();
    await page.getByRole('link', { name: /Launch ERP/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText('Sign in to your ERP Workspace')).toBeVisible();
  });

  const roleCases = [
    { email: 'procurement@meridian.example.com', heading: 'Procurement Workspace' },
    { email: 'warehouse@meridian.example.com', heading: 'Warehouse & Inventory' },
    { email: 'sales@meridian.example.com', heading: 'Sales & Order-to-Cash' },
    { email: 'finance@meridian.example.com', heading: 'Finance & Double-Entry Accounting' },
    { email: 'manager@meridian.example.com', heading: 'Manager Approvals & Executive BI' },
    { email: 'admin@meridian.example.com', heading: 'ERP Administration & Governance' },
  ];

  for (const rc of roleCases) {
    test(`logs in as ${rc.email} and loads ${rc.heading}`, async ({ page }) => {
      await signIn(page, rc.email, rc.email.split('@')[0]);
      await expect(page.getByRole('heading', { name: new RegExp(rc.heading) })).toBeVisible();
    });
  }
});

test('purchase order, independent approval, receipt, invoice match and sandbox payment', async ({ browser }, testInfo) => {
  test.skip(process.env.E2E_WRITE_WORKFLOWS !== 'true', 'Requires a seeded synthetic database and write authorization');
  test.setTimeout(90_000);

  const procurement = await browser.newPage(testInfo.project.use);
  const manager = await browser.newPage(testInfo.project.use);
  const warehouse = await browser.newPage(testInfo.project.use);
  const finance = await browser.newPage(testInfo.project.use);
  try {
    const readyContext = procurement.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/v1/org/context' && response.ok(),
    );
    await signIn(procurement, 'procurement@meridian.example.com', 'procurement');
    await procurement.getByRole('button', { name: 'New Purchase Order' }).click();
    const draft = procurement.getByRole('heading', { name: 'Create Draft Purchase Order' }).locator('..');
    await expect(draft.getByRole('combobox').first().locator('option').first()).toBeAttached();
    await expect(draft.getByRole('combobox').nth(1).locator('option').first()).toBeAttached();
    await readyContext;
    await procurement.getByPlaceholder('Quantity', { exact: true }).fill('2');
    await procurement.getByPlaceholder('Unit Price (INR)').fill('500');
    const created = posted(procurement, '/purchase-orders');
    await procurement.getByRole('button', { name: 'Create Draft PO' }).click();
    const orderResponse = await created;
    expect(orderResponse.status(), await orderResponse.text()).toBe(201);
    const { data: order } = await orderResponse.json();

    const submitted = posted(procurement, `/purchase-orders/${order.id}/submit`);
    await procurement.getByRole('row').filter({ hasText: order.number }).getByRole('button', { name: 'Submit' }).click();
    expect((await submitted).status()).toBe(200);

    await signIn(manager, 'manager@meridian.example.com', 'manager');
    const approval = manager.getByText(order.number, { exact: true })
      .locator('xpath=ancestor::div[contains(@class,"space-y-2")][1]');
    await approval.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(approval).toHaveCount(0);

    await signIn(warehouse, 'warehouse@meridian.example.com', 'warehouse');
    await warehouse.getByRole('button', { name: 'Receive Approved POs' }).click();
    const receipt = posted(warehouse, '/goods-receipts');
    await warehouse.getByText(order.number, { exact: true })
      .locator('xpath=ancestor::div[contains(@class,"sm:items-center")][1]')
      .getByRole('button', { name: /Post Goods Receipt/ }).click();
    const receiptResponse = await receipt;
    expect(receiptResponse.status()).toBe(201);
    const { data: receiptResult } = await receiptResponse.json();

    await signIn(finance, 'finance@meridian.example.com', 'finance');
    const authorization = await browserAuth(finance);
    const invoice = await finance.request.post(`${apiBase}/vendor-invoices`, {
      headers: authorization,
      data: {
        vendorId: order.vendorId,
        purchaseOrderId: order.id,
        goodsReceiptId: receiptResult.receipt.id,
        invoiceNumber: `E2E-${order.number}`,
        lines: [{ productId: order.lines[0].productId, description: 'Synthetic matched receipt', quantity: '2', unitPrice: '500', taxRatePercent: '18' }],
      },
    });
    expect(invoice.status(), await invoice.text()).toBe(201);
    const { data: { invoice: payable } } = await invoice.json();
    expect(payable.matchStatus).toBe('MATCHED');
    const pay = () => finance.request.post(`${apiBase}/payments`, {
      headers: { ...authorization, 'Idempotency-Key': `e2e-${order.id}` },
      data: { direction: 'OUTBOUND', vendorInvoiceId: payable.id, amount: '1180.00', method: 'SANDBOX_BANK_TRANSFER' },
    });
    const first = await pay();
    const second = await pay();
    expect(first.ok()).toBeTruthy();
    expect(second.ok()).toBeTruthy();
    expect((await first.json()).data.payment.id).toBe((await second.json()).data.payment.id);
  } finally {
    await Promise.all([procurement, manager, warehouse, finance].map((page) => page.close()));
  }
});

test('reserves, ships and invoices a sales order then reconciles sandbox cash', async ({ browser }, testInfo) => {
  test.skip(process.env.E2E_WRITE_WORKFLOWS !== 'true', 'Requires a seeded synthetic database and write authorization');
  test.setTimeout(90_000);
  const sales = await browser.newPage(testInfo.project.use);
  const warehouse = await browser.newPage(testInfo.project.use);
  const finance = await browser.newPage(testInfo.project.use);
  try {
    await signIn(sales, 'sales@meridian.example.com', 'sales');
    const salesHeaders = await browserAuth(sales);
    const [context, customers, stock] = await Promise.all([
      responseData(await sales.request.get(`${apiBase}/org/context`, { headers: salesHeaders }), 200),
      responseData(await sales.request.get(`${apiBase}/customers?pageSize=5`, { headers: salesHeaders }), 200),
      responseData(await sales.request.get(`${apiBase}/inventory/balances`, { headers: salesHeaders }), 200),
    ]);
    const available = stock.find((item: { quantityOnHand: string; quantityReserved: string; avgUnitCost: string }) =>
      Number(item.quantityOnHand) - Number(item.quantityReserved) >= 1 && Number(item.avgUnitCost) > 0,
    );
    const depot = context.warehouses.find((item: { id: string }) => item.id === available.warehouse.id);
    const order = await responseData(await sales.request.post(`${apiBase}/sales-orders`, {
      headers: salesHeaders,
      data: { customerId: customers[0].id, branchId: depot.branchId, warehouseId: depot.id,
        lines: [{ productId: available.product.id, quantity: '1', unitPrice: '1000', taxRatePercent: '18' }] },
    }), 201);
    await sales.reload();
    const row = sales.getByRole('row').filter({ hasText: order.number });
    const reserved = posted(sales, `/sales-orders/${order.id}/reserve`);
    await row.getByRole('button', { name: 'Reserve Stock' }).click();
    expect((await reserved).status()).toBe(200);

    await signIn(warehouse, 'warehouse@meridian.example.com', 'warehouse');
    const ship = await responseData(await warehouse.request.post(`${apiBase}/shipments`, {
      headers: await browserAuth(warehouse),
      data: { salesOrderId: order.id, lines: [{ salesOrderLineId: order.lines[0].id, quantityShipped: '1' }] },
    }), 201);
    expect(ship.journal.totalDebit).toBe(ship.journal.totalCredit);

    const billed = posted(sales, `/customer-invoices/from-so/${order.id}`);
    await row.getByRole('button', { name: 'Create Invoice' }).click();
    const bill = await responseData(await billed, 201);
    expect(bill.journal.totalDebit).toBe(bill.journal.totalCredit);

    await signIn(finance, 'finance@meridian.example.com', 'finance');
    const financeHeaders = await browserAuth(finance);
    const payment = await responseData(await finance.request.post(`${apiBase}/payments`, {
      headers: { ...financeHeaders, 'Idempotency-Key': `e2e-receive-${order.id}` },
      data: { direction: 'INBOUND', customerInvoiceId: bill.invoice.id, amount: '1180.00', method: 'SANDBOX_BANK_TRANSFER' },
    }), 201);
    expect(payment.journal.totalDebit).toBe(payment.journal.totalCredit);
    expect(payment.payment.isSandbox).toBe(true);
    const reports = await responseData(await finance.request.get(`${apiBase}/accounting/reports`, { headers: financeHeaders }), 200);
    expect(reports.trialBalance.balanced).toBe(true);
  } finally {
    await Promise.all([sales, warehouse, finance].map((page) => page.close()));
  }
});
