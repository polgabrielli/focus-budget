import { describe, it, expect } from 'vitest';
import {
  resolveMonthOpeningBalance,
  calculateCalibratedOpeningBalance,
  formatMonthLabel,
} from '../carryoverService';
import { type MonthBalanceAnchor, type Transaction } from '../../types';

const makeTx = (overrides: Partial<Transaction>): Transaction => ({
  id: 'tx-1',
  amount: 1000,
  type: 'expense',
  categoryId: 'cat-super',
  currency: 'ARS',
  exchangeRate: 1400,
  date: '2026-12-05',
  createdAt: '2026-12-05T12:00:00Z',
  updatedAt: '2026-12-05T12:00:00Z',
  deletedAt: null,
  ...overrides,
});

describe('carryoverService', () => {
  it('returns 0 with source="none" when no anchor exists at or before targetMonth', () => {
    const anchors: MonthBalanceAnchor[] = [
      {
        month: '2026-12',
        openingBalance: -676139.09,
        currency: 'ARS',
        mode: 'manual',
        updatedAt: '2026-12-08T12:00:00Z',
      },
    ];

    // November is BEFORE the December anchor, so it should remain clean (0, none)
    const nov = resolveMonthOpeningBalance('2026-11', anchors, [], 'ARS', 1400);
    expect(nov.amount).toBe(0);
    expect(nov.source).toBe('none');
    expect(nov.directAnchor).toBeNull();
  });

  it('uses direct anchor when targetMonth matches an anchor (including negative overdraft)', () => {
    const anchors: MonthBalanceAnchor[] = [
      {
        month: '2026-12',
        openingBalance: -676139.09,
        currency: 'ARS',
        mode: 'manual',
        note: 'Descubierto noviembre',
        updatedAt: '2026-12-08T12:00:00Z',
      },
    ];

    const dec = resolveMonthOpeningBalance('2026-12', anchors, [], 'ARS', 1400);
    expect(dec.amount).toBe(-676139.09);
    expect(dec.source).toBe('anchor');
    expect(dec.directAnchor?.month).toBe('2026-12');
  });

  it('automatically rolls over closing balance across subsequent months without double counting', () => {
    const anchors: MonthBalanceAnchor[] = [
      {
        month: '2026-12',
        openingBalance: -676139.09,
        currency: 'ARS',
        mode: 'manual',
        updatedAt: '2026-12-08T12:00:00Z',
      },
    ];

    const txs: Transaction[] = [
      // Nov tx should be ignored because anchor starts in Dec
      makeTx({ id: 't-nov', date: '2026-11-20', type: 'expense', amount: 500000 }),
      // Dec income & expenses
      makeTx({ id: 't-dec-inc', date: '2026-12-03', type: 'income', amount: 2508008.97 }),
      makeTx({ id: 't-dec-exp', date: '2026-12-05', type: 'expense', amount: 965446.24 }),
      // Soft-deleted tx must be ignored
      makeTx({
        id: 't-del',
        date: '2026-12-06',
        type: 'expense',
        amount: 99999,
        deletedAt: '2026-12-07T00:00:00Z',
      }),
      // Jan tx should NOT be included in Jan opening balance
      makeTx({ id: 't-jan-exp', date: '2027-01-02', type: 'expense', amount: 100000 }),
    ];

    const jan = resolveMonthOpeningBalance('2027-01', anchors, txs, 'ARS', 1400);
    expect(jan.source).toBe('auto');
    expect(jan.originMonth).toBe('2026-12');
    // -676139.09 + 2508008.97 - 965446.24 = 866423.64
    expect(jan.amount).toBeCloseTo(866423.64, 2);

    // Feb should include Jan's -100,000 expense too
    const feb = resolveMonthOpeningBalance('2027-02', anchors, txs, 'ARS', 1400);
    expect(feb.source).toBe('auto');
    expect(feb.amount).toBeCloseTo(766423.64, 2);
  });

  it('converts opening balance across ARS and USD cleanly', () => {
    const anchors: MonthBalanceAnchor[] = [
      {
        month: '2026-12',
        openingBalance: -140000,
        currency: 'ARS',
        mode: 'manual',
        updatedAt: '2026-12-08T12:00:00Z',
      },
    ];

    const inUsd = resolveMonthOpeningBalance('2026-12', anchors, [], 'USD', 1400);
    expect(inUsd.amount).toBe(-100);
  });

  it('calculates exact calibrated opening balance from desired bank balance', () => {
    // Month flow = 2,508,008.97 - 965,446.24 = +1,542,562.73
    // Real bank balance today = 876,393.60
    const opening = calculateCalibratedOpeningBalance(876393.6, 2508008.97, 965446.24);
    expect(opening).toBe(-666169.13);
    expect(Math.round((opening + (2508008.97 - 965446.24)) * 100) / 100).toBe(876393.6);
  });

  it('formats month strings into Spanish labels', () => {
    expect(formatMonthLabel('2026-12')).toBe('Diciembre 2026');
    expect(formatMonthLabel('2027-01')).toBe('Enero 2027');
  });
});
