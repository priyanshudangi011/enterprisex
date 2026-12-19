import { describe, expect, it } from 'vitest';
import {
  addMoney,
  hasPermission,
  isBalancedJournal,
  multiplyQtyPrice,
  percentOfMoney,
  weightedAverageCost,
} from './index.js';

describe('@enterprisex/shared', () => {
  it('performs exact decimal arithmetic without floating point drift', () => {
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(multiplyQtyPrice('3', '33.3333')).toBe('100.00');
    expect(percentOfMoney('1000.00', '18')).toBe('180.00');
  });

  it('validates balanced double-entry journals', () => {
    const ok = isBalancedJournal([
      { debit: '1250.55', credit: '0.00' },
      { debit: '0.00', credit: '1000.00' },
      { debit: '0.00', credit: '250.55' },
    ]);
    expect(ok.balanced).toBe(true);
    expect(ok.difference).toBe('0.00');

    const bad = isBalancedJournal([
      { debit: '100.00', credit: '0.00' },
      { debit: '0.00', credit: '99.99' },
    ]);
    expect(bad.balanced).toBe(false);
    expect(bad.difference).toBe('0.01');
  });

  it('computes weighted-average inventory cost', () => {
    const wac = weightedAverageCost('10', '100.0000', '10', '120.0000');
    expect(wac).toBe('110.0000');
  });

  it('enforces separation of duties for ERP_ADMIN', () => {
    expect(hasPermission('ERP_ADMIN', 'po:approve')).toBe(false);
    expect(hasPermission('ERP_ADMIN', 'approval:decide')).toBe(false);
    expect(hasPermission('ERP_ADMIN', 'payment:record')).toBe(false);
    expect(hasPermission('DEPARTMENT_MANAGER', 'approval:decide')).toBe(true);
    expect(hasPermission('FINANCE_OFFICER', 'payment:record')).toBe(true);
  });
});
