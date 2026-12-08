import {
  type CurrencyCode,
  type MonthBalanceAnchor,
  type Transaction,
} from '../types';
import { convertAmount } from './currencyService';

export type CarryoverSource = 'anchor' | 'auto' | 'none';

export interface CarryoverResolution {
  /** Signed opening balance for targetMonth in activeCurrency */
  amount: number;
  /** 'anchor' = explicitly set/calibrated on targetMonth, 'auto' = rolled over from earlier anchor, 'none' = no anchor yet */
  source: CarryoverSource;
  /** The anchor on targetMonth if one exists directly */
  directAnchor: MonthBalanceAnchor | null;
  /** The anchor month used as starting reference (either targetMonth or an earlier month) */
  originMonth: string | null;
}

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function formatMonthLabel(monthStr: string): string {
  const [yearStr, mStr] = monthStr.split('-');
  const idx = Math.max(0, Math.min(11, parseInt(mStr, 10) - 1));
  return `${MONTH_NAMES[idx]} ${yearStr}`;
}

function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Resolves the opening balance (carryover) for `targetMonth` ('YYYY-MM') in `activeCurrency`.
 *
 * Rules:
 * 1. If there is a direct anchor for `targetMonth`, return its openingBalance (converted to activeCurrency).
 * 2. Otherwise, find the most recent anchor strictly before `targetMonth` (`anchor.month < targetMonth`).
 *    Start from that anchor's openingBalance and add the net cash flow (income - expense) of every
 *    non-deleted transaction between `[anchor.month, targetMonth)`.
 * 3. If no anchor exists at or before `targetMonth`, return 0 (`source: 'none'`).
 */
export function resolveMonthOpeningBalance(
  targetMonth: string,
  anchors: MonthBalanceAnchor[],
  allTransactions: Transaction[],
  activeCurrency: CurrencyCode,
  fallbackRate: number
): CarryoverResolution {
  const safeRate = fallbackRate > 0 ? fallbackRate : 1400;

  const directAnchor = anchors.find((a) => a.month === targetMonth) || null;
  if (directAnchor) {
    const converted = convertAmount(
      directAnchor.openingBalance,
      directAnchor.currency,
      activeCurrency,
      safeRate
    );
    return {
      amount: roundMoney(converted),
      source: 'anchor',
      directAnchor,
      originMonth: directAnchor.month,
    };
  }

  // Find latest anchor strictly prior to targetMonth (lexicographical YYYY-MM compare)
  const earlierAnchors = anchors
    .filter((a) => /^\d{4}-\d{2}$/.test(a.month) && a.month < targetMonth)
    .sort((a, b) => b.month.localeCompare(a.month));

  const latestEarlier = earlierAnchors[0];
  if (!latestEarlier) {
    return {
      amount: 0,
      source: 'none',
      directAnchor: null,
      originMonth: null,
    };
  }

  let runningBalance = convertAmount(
    latestEarlier.openingBalance,
    latestEarlier.currency,
    activeCurrency,
    safeRate
  );

  for (const tx of allTransactions) {
    if (tx.deletedAt) continue;
    const txMonth = tx.date.substring(0, 7);
    if (txMonth >= latestEarlier.month && txMonth < targetMonth) {
      const rateToUse = tx.exchangeRate || safeRate;
      const val = convertAmount(tx.amount, tx.currency, activeCurrency, rateToUse);
      if (tx.type === 'income') {
        runningBalance += val;
      } else {
        runningBalance -= val;
      }
    }
  }

  return {
    amount: roundMoney(runningBalance),
    source: 'auto',
    directAnchor: null,
    originMonth: latestEarlier.month,
  };
}

/**
 * Given the real money the user currently sees in their bank/wallet (`desiredCurrentBalance`)
 * and this month's recorded income/expense flow, computes the exact opening balance needed
 * so that `openingBalance + monthIncome - monthExpense === desiredCurrentBalance`.
 */
export function calculateCalibratedOpeningBalance(
  desiredCurrentBalance: number,
  monthIncome: number,
  monthExpense: number
): number {
  const monthNet = monthIncome - monthExpense;
  return roundMoney(desiredCurrentBalance - monthNet);
}
