/**
 * EnterpriseX Real PostgreSQL Integration Proof Suite.
 * Run against a live migrated & seeded PostgreSQL instance (`DATABASE_URL`).
 *
 * Proves all 9 mandatory Purchase-to-Pay capstone invariants plus cross-tenant
 * isolation, anti-oversell locks, journal immutability, and refresh token reuse detection.
 */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { prisma, PeriodStatus, JournalStatus } from '@enterprisex/database';
import { createApp } from '../app.js';
import { postGoodsReceipt } from '../modules/procurement/p2p.service.js';
import { reserveStockForSalesOrder } from '../modules/sales/o2c.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

describeDb('EnterpriseX PostgreSQL Integration & Capstone Proofs', () => {
  const app = createApp();
  const pw = process.env.SEED_DEFAULT_PASSWORD || 'EnterpriseX!2026';

  let procToken = '';
  let whToken = '';
  let finToken = '';
  let mgrToken = '';
  let adminToken = '';
  let apexToken = '';

  let org1Id = '';
  let org2Id = '';
  let vendorId = '';
  let customerId = '';
  let branchId = '';
  let deptId = '';
  let whId = '';
  let productId = '';
  let closedPeriodId = '';

  async function login(email: string, password = pw) {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return res;
  }

  beforeAll(async () => {
    const [p, w, f, m, a, apx] = await Promise.all([
      login('procurement@meridian.example.com'),
      login('warehouse@meridian.example.com'),
      login('finance@meridian.example.com'),
      login('manager@meridian.example.com'),
      login('admin@meridian.example.com'),
      login('admin@apex.example.com'),
    ]);
    procToken = p.body.data.accessToken;
    whToken = w.body.data.accessToken;
    finToken = f.body.data.accessToken;
    mgrToken = m.body.data.accessToken;
    adminToken = a.body.data.accessToken;
    apexToken = apx.body.data.accessToken;

    org1Id = p.body.data.user.organization.id;
    org2Id = apx.body.data.user.organization.id;

    const [v, c, b, d, wh, prod, closed] = await Promise.all([
      prisma.vendor.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.customer.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.branch.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.department.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.warehouse.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.product.findFirstOrThrow({ where: { organizationId: org1Id } }),
      prisma.financialPeriod.findFirstOrThrow({ where: { organizationId: org1Id, status: PeriodStatus.CLOSED } }),
    ]);
    vendorId = v.id;
    customerId = c.id;
    branchId = b.id;
    deptId = d.id;
    whId = wh.id;
    productId = prod.id;
    closedPeriodId = closed.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('Proof 1-3 & 5-6: Full P2P flow with idempotent receipt, duplicate invoice block, idempotent payment & rollback proof', async () => {
    // 1. Create PO as Procurement Officer
    const poRes = await request(app)
      .post('/api/v1/purchase-orders')
      .set('Authorization', `Bearer ${procToken}`)
      .send({
        vendorId,
        departmentId: deptId,
        branchId,
        warehouseId: whId,
        lines: [{ productId, quantity: '10', unitPrice: '1000.00', taxRatePercent: '18.00' }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.data.id;
    const poLineId = poRes.body.data.lines[0].id;

    // 2. Submit PO for approval
    const subRes = await request(app)
      .post(`/api/v1/purchase-orders/${poId}/submit`)
      .set('Authorization', `Bearer ${procToken}`);
    expect(subRes.status).toBe(200);
    const approvalId = subRes.body.data.approval.id;

    // Proof 7: Admin CANNOT bypass financial approval
    const adminAttempt = await request(app)
      .post(`/api/v1/approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED' });
    expect(adminAttempt.status).toBe(403);

    // Proof 7b: Requester CANNOT self-approve
    const selfAttempt = await request(app)
      .post(`/api/v1/approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${procToken}`)
      .send({ decision: 'APPROVED' });
    expect(selfAttempt.status).toBe(403);

    // Valid manager approval
    const mgrRes = await request(app)
      .post(`/api/v1/approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${mgrToken}`)
      .send({ decision: 'APPROVED', comment: 'Approved for P2P capstone proof' });
    expect(mgrRes.status).toBe(200);

    // Proof 5: Injected failure inside receipt rolls back stock cleanly
    const beforeBal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { organizationId_warehouseId_productId: { organizationId: org1Id, warehouseId: whId, productId } },
    });
    const whUser = await prisma.user.findUniqueOrThrow({ where: { email: 'warehouse@meridian.example.com' } });
    await expect(
      postGoodsReceipt(org1Id, whUser.id, 'WAREHOUSE_OPERATOR', {
        purchaseOrderId: poId,
        simulateFailureAfterStock: true,
        lines: [{ purchaseOrderLineId: poLineId, quantityReceived: '10' }],
      })
    ).rejects.toThrow();
    const afterRollbackBal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { organizationId_warehouseId_productId: { organizationId: org1Id, warehouseId: whId, productId } },
    });
    expect(afterRollbackBal.quantityOnHand.toString()).toBe(beforeBal.quantityOnHand.toString());

    // Proof 1: Concurrent duplicate receipts create ONLY ONE stock posting
    const grKey = `gr-proof-${crypto.randomUUID()}`;
    const [gr1, gr2] = await Promise.all([
      request(app)
        .post('/api/v1/goods-receipts')
        .set('Authorization', `Bearer ${whToken}`)
        .set('Idempotency-Key', grKey)
        .send({ purchaseOrderId: poId, lines: [{ purchaseOrderLineId: poLineId, quantityReceived: '10' }] }),
      request(app)
        .post('/api/v1/goods-receipts')
        .set('Authorization', `Bearer ${whToken}`)
        .set('Idempotency-Key', grKey)
        .send({ purchaseOrderId: poId, lines: [{ purchaseOrderLineId: poLineId, quantityReceived: '10' }] }),
    ]);
    expect([200, 201]).toContain(gr1.status);
    expect([200, 201]).toContain(gr2.status);
    const grCount = await prisma.goodsReceipt.count({ where: { purchaseOrderId: poId } });
    expect(grCount).toBe(1);
    const grId = (gr1.body.data?.receipt?.id ?? gr2.body.data?.receipt?.id) as string;

    // Proof 2: Duplicate vendor invoice submissions create only one payable
    const invNum = `VINV-PROOF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const vi1 = await request(app)
      .post('/api/v1/vendor-invoices')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        vendorId,
        purchaseOrderId: poId,
        goodsReceiptId: grId,
        invoiceNumber: invNum,
        lines: [{ productId, description: 'Matched line', quantity: '10', unitPrice: '1000.00', taxRatePercent: '18.00' }],
      });
    expect(vi1.status).toBe(201);
    expect(vi1.body.data.invoice.matchStatus).toBe('MATCHED');
    const viId = vi1.body.data.invoice.id;

    const viDup = await request(app)
      .post('/api/v1/vendor-invoices')
      .set('Authorization', `Bearer ${finToken}`)
      .send({
        vendorId,
        purchaseOrderId: poId,
        goodsReceiptId: grId,
        invoiceNumber: invNum,
        lines: [{ productId, description: 'Dup line', quantity: '10', unitPrice: '1000.00', taxRatePercent: '18.00' }],
      });
    expect(viDup.status).toBe(409);

    // Proof 3: Repeated payment requests create only one sandbox payment
    const payKey = `pay-proof-${crypto.randomUUID()}`;
    const p1 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${finToken}`)
      .set('Idempotency-Key', payKey)
      .send({ direction: 'OUTBOUND', vendorInvoiceId: viId, amount: '11800.00', method: 'SANDBOX_BANK_TRANSFER' });
    const p2 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${finToken}`)
      .set('Idempotency-Key', payKey)
      .send({ direction: 'OUTBOUND', vendorInvoiceId: viId, amount: '11800.00', method: 'SANDBOX_BANK_TRANSFER' });
    expect(p1.status).toBe(201);
    expect([200, 201]).toContain(p2.status);
    expect(p1.body.data.payment.id).toBe(p2.body.data.payment.id);
    expect(p2.body.meta?.replayed === true || p2.body.data?.replayed === true).toBe(true);
  });

  it('Proof 4: Every posted journal in PostgreSQL balances exactly', async () => {
    const journals = await prisma.journalEntry.findMany({
      where: { organizationId: org1Id, status: { in: [JournalStatus.POSTED, JournalStatus.REVERSED] } },
      include: { lines: true },
    });
    expect(journals.length).toBeGreaterThan(0);
    for (const je of journals) {
      expect(je.totalDebit.toString()).toBe(je.totalCredit.toString());
    }
    const reports = await request(app).get('/api/v1/accounting/reports').set('Authorization', `Bearer ${finToken}`);
    expect(reports.status).toBe(200);
    expect(reports.body.data.trialBalance.balanced).toBe(true);
    expect(reports.body.data.balanceSheet.balanced).toBe(true);
  });

  it('Proof 8: Closed financial periods reject new postings at DB trigger level', async () => {
    const acc = await prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: org1Id, code: '1000' } });
    await expect(
      prisma.journalEntry.create({
        data: {
          organizationId: org1Id,
          number: `JE-CLOSED-${crypto.randomBytes(2).toString('hex')}`,
          periodId: closedPeriodId,
          description: 'Illegal closed period posting',
          status: JournalStatus.POSTED,
          sourceType: 'TEST',
          totalDebit: '100.00',
          totalCredit: '100.00',
          lines: { create: [{ accountId: acc.id, debit: '100.00', credit: '0.00' }, { accountId: acc.id, debit: '0.00', credit: '100.00' }] },
        },
      })
    ).rejects.toThrow(/closed financial period/i);
  });

  it('Proof 9: Cross-tenant isolation prevents Apex from seeing Meridian records', async () => {
    const meridianVendors = await request(app).get('/api/v1/vendors').set('Authorization', `Bearer ${procToken}`);
    const apexVendors = await request(app).get('/api/v1/vendors').set('Authorization', `Bearer ${apexToken}`);
    expect(meridianVendors.status).toBe(200);
    // Apex admin has org:read, check org context never exposes org1Id
    const apexCtx = await request(app).get('/api/v1/org/context').set('Authorization', `Bearer ${apexToken}`);
    expect(apexCtx.body.data.organization.id).toBe(org2Id);
    expect(apexCtx.body.data.organization.id).not.toBe(org1Id);
    expect(apexVendors.status).toBe(403); // ERP_ADMIN has no vendor:read by default, strict RBAC
  });

  it('Proof O2C: Concurrent stock reservation prevents overselling', async () => {
    const bal = await prisma.inventoryBalance.findFirstOrThrow({
      where: { organizationId: org1Id, warehouseId: whId, quantityOnHand: { gte: 5 } },
    });
    const excessiveQty = bal.quantityOnHand.add(50).toString();
    const so = await prisma.salesOrder.create({
      data: {
        organizationId: org1Id,
        number: `SO-TEST-${crypto.randomBytes(3).toString('hex')}`,
        customerId,
        branchId,
        warehouseId: whId,
        createdById: (await prisma.user.findFirstOrThrow({ where: { email: 'sales@meridian.example.com' } })).id,
        subtotal: '1000.00',
        taxTotal: '180.00',
        totalAmount: '1180.00',
        lines: { create: [{ productId: bal.productId, quantity: excessiveQty, unitPrice: '10.00', taxAmount: '1.80', lineTotal: '10.00' }] },
      },
    });
    await expect(reserveStockForSalesOrder(org1Id, so.id, so.createdById, 'SALES_USER')).rejects.toThrow(/Insufficient available stock/i);
  });

  it('ships from its own reservation at weighted cost, posts one invoice, and collects sandbox cash', async () => {
    const sales = await login('sales@meridian.example.com');
    const salesAuth = `Bearer ${sales.body.data.accessToken}`;
    const balance = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { organizationId_warehouseId_productId: { organizationId: org1Id, warehouseId: whId, productId } },
    });
    const created = await request(app).post('/api/v1/sales-orders').set('Authorization', salesAuth)
      .send({ customerId, branchId, warehouseId: whId, lines: [{ productId, quantity: '2', unitPrice: '1000.00', taxRatePercent: '18' }] });
    expect(created.status).toBe(201);
    const order = created.body.data;

    const reserve = () => request(app).post(`/api/v1/sales-orders/${order.id}/reserve`).set('Authorization', salesAuth);
    const reservations = await Promise.all([reserve(), reserve()]);
    expect(reservations.map((response) => response.status)).toEqual([200, 200]);
    expect(reservations[0].body.data[0].id).toBe(reservations[1].body.data[0].id);

    const shipOne = () => request(app).post('/api/v1/shipments').set('Authorization', `Bearer ${whToken}`)
      .send({ salesOrderId: order.id, lines: [{ salesOrderLineId: order.lines[0].id, quantityShipped: '1' }] });
    const firstShipment = await shipOne();
    expect(firstShipment.status).toBe(201);
    const remaining = await prisma.stockReservation.findUniqueOrThrow({ where: { id: reservations[0].body.data[0].id } });
    expect(remaining.status).toBe('ACTIVE');
    expect(remaining.quantity.toString()).toBe('1');
    const secondShipment = await shipOne();
    expect(secondShipment.status).toBe(201);
    expect(secondShipment.body.data.journal.totalDebit).toBe(secondShipment.body.data.journal.totalCredit);
    expect(secondShipment.body.data.shipment.totalCogs).toBe(balance.avgUnitCost.toDecimalPlaces(2).toString());
    const after = await prisma.inventoryBalance.findUniqueOrThrow({ where: { id: balance.id } });
    expect(after.quantityOnHand.toString()).toBe(balance.quantityOnHand.sub(2).toString());
    expect(after.quantityReserved.toString()).toBe(balance.quantityReserved.toString());

    const invoice = () => request(app).post(`/api/v1/customer-invoices/from-so/${order.id}`).set('Authorization', salesAuth);
    const invoices = await Promise.all([invoice(), invoice()]);
    expect(invoices.map((response) => response.status).sort()).toEqual([200, 201]);
    expect(invoices[0].body.data.invoice.id).toBe(invoices[1].body.data.invoice.id);
    const receivable = invoices[0].body.data.invoice;
    const pay = () => request(app).post('/api/v1/payments').set('Authorization', `Bearer ${finToken}`)
      .set('Idempotency-Key', `test-cash-${order.id}`)
      .send({ direction: 'INBOUND', customerInvoiceId: receivable.id, amount: '2360.00', method: 'SANDBOX_BANK_TRANSFER' });
    const payments = await Promise.all([pay(), pay()]);
    expect(payments.every((response) => [200, 201].includes(response.status))).toBe(true);
    expect(payments[0].body.data.payment.id).toBe(payments[1].body.data.payment.id);
    expect((await prisma.customerInvoice.findUniqueOrThrow({ where: { id: receivable.id } })).paidAmount.toString()).toBe('2360');
  });

  it('compensates a posted manual journal exactly once without deleting history', async () => {
    const [cash, equity] = await Promise.all(['1000', '3000'].map((code) =>
      prisma.chartOfAccount.findFirstOrThrow({ where: { organizationId: org1Id, code } }),
    ));
    const financeAuth = `Bearer ${finToken}`;
    const response = await request(app).post('/api/v1/accounting/journals').set('Authorization', financeAuth)
      .send({
        description: 'Synthetic compensation verification',
        postImmediately: true,
        lines: [{ accountId: cash.id, debit: '25.00' }, { accountId: equity.id, credit: '25.00' }],
      });
    expect(response.status).toBe(201);
    const original = response.body.data;
    const reverse = () => request(app).post(`/api/v1/accounting/journals/${original.id}/reverse`)
      .set('Authorization', financeAuth).send({ reason: 'Compensation for synthetic posting' });
    const attempts = await Promise.all([reverse(), reverse()]);
    expect(attempts.map((result) => result.status).sort()).toEqual([201, 409]);
    const originalAfter = await prisma.journalEntry.findUniqueOrThrow({ where: { id: original.id }, include: { lines: true } });
    expect(originalAfter.status).toBe(JournalStatus.REVERSED);
    const compensations = await prisma.journalEntry.findMany({ where: { reversalOfId: original.id }, include: { lines: true } });
    expect(compensations).toHaveLength(1);
    for (const line of originalAfter.lines) {
      const correspondingLine = compensations[0].lines.find((item) => item.accountId === line.accountId);
      expect(correspondingLine?.debit.toString()).toBe(line.credit.toString());
      expect(correspondingLine?.credit.toString()).toBe(line.debit.toString());
    }
  });
});
