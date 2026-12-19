import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT = path.resolve('docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const BASE = (process.env.E2E_BASE_URL || 'http://localhost:3080').replace(/\/$/, '');
const PW = process.env.SEED_DEFAULT_PASSWORD || 'EnterpriseX!2026';

// Locate installed Chromium binary cleanly
const localApp = process.env.LOCALAPPDATA || '';
const candidates = [
  path.join(localApp, 'ms-playwright', 'chromium-1260', 'chrome-win64', 'chrome.exe'),
  path.join(localApp, 'ms-playwright', 'chromium-1260', 'chrome-win', 'chrome.exe'),
  path.join(localApp, 'ms-playwright', 'chromium-1259', 'chrome-win64', 'chrome.exe'),
  path.join(localApp, 'ms-playwright', 'chromium-1259', 'chrome-win', 'chrome.exe'),
];
const executablePath = candidates.find((p) => fs.existsSync(p));

async function run() {
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const report = [];
  const check = async (name, fn) => {
    try {
      await fn();
      report.push({ name, status: 'PASS', origin: BASE });
      console.log(`PASS: ${name}`);
    } catch (err) {
      report.push({ name, status: 'FAIL', origin: BASE, error: err.message });
      console.error(`FAIL: ${name} -> ${err.message}`);
    }
  };

  await check('landing-page', async () => {
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.getByText('Engineered for Integrity').waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(OUT, '01_landing.png'), fullPage: false });
  });

  const roles = [
    { file: '02_procurement.png', email: 'procurement@meridian.example.com', waitText: 'Procurement Workspace' },
    { file: '03_warehouse.png', email: 'warehouse@meridian.example.com', waitText: 'Warehouse & Inventory' },
    { file: '04_sales.png', email: 'sales@meridian.example.com', waitText: 'Sales & Order-to-Cash' },
    { file: '05_finance.png', email: 'finance@meridian.example.com', waitText: 'Finance & Double-Entry Accounting' },
    { file: '06_manager.png', email: 'manager@meridian.example.com', waitText: 'Manager Approvals & Executive BI' },
    { file: '07_admin.png', email: 'admin@meridian.example.com', waitText: 'ERP Administration & Governance' },
  ];

  for (const r of roles) {
    await check(r.file, async () => {
      await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
      await page.fill('#email', r.email);
      await page.fill('#password', PW);
      await page.getByRole('button', { name: 'Sign In' }).click();
      await page.getByText(r.waitText).waitFor({ timeout: 15000 });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(OUT, r.file), fullPage: false });
    });
  }

  await check('08_ai_assistant.png', async () => {
    await page.getByRole('button', { name: /AI ERP Assistant/i }).first().click();
    await page.getByPlaceholder(/Ask about stock/i).fill('Mera low stock kitna hai batao?');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText(/Low-Stock Alerts|Authorized Procurement/i).first().waitFor({ timeout: 12000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, '08_ai_assistant.png'), fullPage: false });
  });

  await check('09_mobile.png', async () => {
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mpage = await mctx.newPage();
    await mpage.goto(BASE + '/login', { waitUntil: 'networkidle' });
    await mpage.fill('#email', 'manager@meridian.example.com');
    await mpage.fill('#password', PW);
    await mpage.getByRole('button', { name: 'Sign In' }).click();
    await mpage.getByText('Manager Approvals & Executive BI').waitFor({ timeout: 15000 });
    await mpage.waitForTimeout(1000);
    await mpage.screenshot({ path: path.join(OUT, '09_mobile.png'), fullPage: false });
    await mctx.close();
  });

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  const fails = report.filter((r) => r.status === 'FAIL').length;
  process.exit(fails > 0 ? 1 : 0);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
