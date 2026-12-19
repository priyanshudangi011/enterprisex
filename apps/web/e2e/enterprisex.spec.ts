import { expect, test } from '@playwright/test';

const PW = process.env.SEED_DEFAULT_PASSWORD || 'EnterpriseX!2026';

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
      await page.goto('/login');
      await page.fill('#email', rc.email);
      await page.fill('#password', PW);
      await page.getByRole('button', { name: 'Sign In' }).click();
      await expect(page.getByText(rc.heading)).toBeVisible({ timeout: 15_000 });
    });
  }
});
