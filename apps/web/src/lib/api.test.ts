import { describe, expect, it } from 'vitest';
import { formatINR, roleRoute } from './api';

describe('EnterpriseX web helpers', () => {
  it('formats INR amounts with proper grouping', () => {
    expect(formatINR('123456.78')).toBe('₹1,23,456.78');
    expect(formatINR(null)).toBe('₹0.00');
  });

  it('routes every role to its dedicated workspace', () => {
    expect(roleRoute('PROCUREMENT_OFFICER')).toBe('/workspace/procurement');
    expect(roleRoute('WAREHOUSE_OPERATOR')).toBe('/workspace/warehouse');
    expect(roleRoute('SALES_USER')).toBe('/workspace/sales');
    expect(roleRoute('FINANCE_OFFICER')).toBe('/workspace/finance');
    expect(roleRoute('DEPARTMENT_MANAGER')).toBe('/workspace/manager');
    expect(roleRoute('ERP_ADMIN')).toBe('/workspace/admin');
  });
});
