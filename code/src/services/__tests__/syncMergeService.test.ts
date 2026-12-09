import { beforeEach, describe, expect, it } from 'vitest';
import { db, seedCategories } from '../../db/db';
import {
  applyRemoteDelta,
  assessDestructiveSync,
  extractDeltaSince,
  mergeRecordSets,
  sanitizeSyncDelta,
} from '../syncMergeService';
import { type Transaction } from '../../types';

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx-1',
    amount: 15000,
    type: 'expense',
    categoryId: 'cat-super',
    subTag: 'Supermercado',
    currency: 'ARS',
    exchangeRate: 1400,
    date: '2026-12-08',
    note: 'Compra semanal',
    commitmentId: null,
    reminderId: null,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('syncMergeService', () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    await db.commitments.clear();
    await db.reminders.clear();
    await db.monthBalances.clear();
    await seedCategories();
  });

  it('merges simultaneous offline additions from mobile and desktop without loss', async () => {
    const desktopTx = makeTx({ id: 'tx-desktop', amount: 12000 });
    const mobileTx = makeTx({ id: 'tx-mobile', amount: 8500 });

    await db.transactions.add(desktopTx);

    const res = await applyRemoteDelta({
      schemaVersion: 4,
      deviceId: 'iphone-11',
      generatedAt: '2026-12-08T12:00:00.000Z',
      since: null,
      transactions: [mobileTx],
      categories: [],
      commitments: [],
      reminders: [],
      monthBalances: [],
    });

    expect(res.applied).toBe(true);
    expect(res.stats.added).toBe(1);

    const all = await db.transactions.toArray();
    expect(all.map((t) => t.id).sort()).toEqual(['tx-desktop', 'tx-mobile']);
  });

  it('resolves conflicts deterministically using Last-Write-Wins (updatedAt)', () => {
    const older = makeTx({
      id: 'tx-conflict',
      amount: 1000,
      updatedAt: '2026-12-08T10:00:00.000Z',
    });
    const newer = makeTx({
      id: 'tx-conflict',
      amount: 2500,
      updatedAt: '2026-12-08T10:05:00.000Z',
    });

    const mergeDesktop = mergeRecordSets([older], [newer], (t) => t.id);
    expect(mergeDesktop.toPut).toHaveLength(1);
    expect(mergeDesktop.toPut[0].amount).toBe(2500);

    // Reverse direction keeps newer local record
    const mergeMobile = mergeRecordSets([newer], [older], (t) => t.id);
    expect(mergeMobile.toPut).toHaveLength(0);
  });

  it('breaks exact timestamp ties identically on both peers', () => {
    const a = makeTx({ id: 'tx-tie', amount: 100, updatedAt: '2026-12-08T10:00:00.000Z' });
    const b = makeTx({ id: 'tx-tie', amount: 900, updatedAt: '2026-12-08T10:00:00.000Z' });

    const sideA = mergeRecordSets([a], [b], (t) => t.id);
    const sideB = mergeRecordSets([b], [a], (t) => t.id);

    const winnerA = sideA.toPut[0] ?? a;
    const winnerB = sideB.toPut[0] ?? b;
    expect(winnerA.amount).toBe(winnerB.amount);
  });

  it('propagates soft-delete tombstones for transactions and month balances', async () => {
    await db.transactions.add(makeTx({ id: 'tx-del', updatedAt: '2026-12-08T09:00:00.000Z' }));
    await db.monthBalances.add({
      month: '2026-12',
      openingBalance: 50000,
      currency: 'ARS',
      mode: 'manual',
      updatedAt: '2026-12-08T09:00:00.000Z',
      deletedAt: null,
    });

    const res = await applyRemoteDelta({
      schemaVersion: 4,
      deviceId: 'iphone-11',
      generatedAt: '2026-12-08T12:00:00.000Z',
      since: null,
      transactions: [
        makeTx({
          id: 'tx-del',
          updatedAt: '2026-12-08T11:00:00.000Z',
          deletedAt: '2026-12-08T11:00:00.000Z',
        }),
      ],
      categories: [],
      commitments: [],
      reminders: [],
      monthBalances: [
        {
          month: '2026-12',
          openingBalance: 50000,
          currency: 'ARS',
          mode: 'manual',
          updatedAt: '2026-12-08T11:00:00.000Z',
          deletedAt: '2026-12-08T11:00:00.000Z',
        },
      ],
    });

    expect(res.applied).toBe(true);
    expect(res.stats.deleted).toBe(2);
    expect((await db.transactions.get('tx-del'))?.deletedAt).toBe('2026-12-08T11:00:00.000Z');
    expect((await db.monthBalances.get('2026-12'))?.deletedAt).toBe('2026-12-08T11:00:00.000Z');
  });

  it('trips Destructive Sync Guard when remote attempts to wipe >25% of local records', async () => {
    const txs = Array.from({ length: 12 }, (_, idx) =>
      makeTx({ id: `tx-${idx}`, updatedAt: '2026-12-08T08:00:00.000Z' })
    );
    await db.transactions.bulkAdd(txs);

    const maliciousWipe = txs.slice(0, 5).map((t) => ({
      ...t,
      updatedAt: '2026-12-08T12:00:00.000Z',
      deletedAt: '2026-12-08T12:00:00.000Z',
    }));

    const blocked = await applyRemoteDelta({
      schemaVersion: 4,
      deviceId: 'iphone-11',
      generatedAt: '2026-12-08T12:00:00.000Z',
      since: null,
      transactions: maliciousWipe,
      categories: [],
      commitments: [],
      reminders: [],
      monthBalances: [],
    });

    expect(blocked.applied).toBe(false);
    expect(blocked.destructiveGuard.triggered).toBe(true);
    expect(blocked.destructiveGuard.proposedDeletions).toBe(5);

    // Local records must remain untouched
    const activeAfterBlock = await db.transactions.filter((t) => !t.deletedAt).count();
    expect(activeAfterBlock).toBe(12);

    // Explicit approval allows applying
    const approved = await applyRemoteDelta(
      {
        schemaVersion: 4,
        deviceId: 'iphone-11',
        generatedAt: '2026-12-08T12:00:00.000Z',
        since: null,
        transactions: maliciousWipe,
        categories: [],
        commitments: [],
        reminders: [],
        monthBalances: [],
      },
      { allowDestructive: true }
    );
    expect(approved.applied).toBe(true);
    expect(await db.transactions.filter((t) => !t.deletedAt).count()).toBe(7);
  });

  it('sanitizes malformed records and filters out invalid entries', () => {
    const sanitized = sanitizeSyncDelta({
      deviceId: 'peer',
      transactions: [
        makeTx({ id: 'ok-1', note: 'a'.repeat(500) }),
        { id: '', amount: -10, date: 'invalid' },
        null,
      ],
      reminders: [
        {
          id: 'rem-1',
          title: 'Luz',
          amount: 10000,
          currency: 'ARS',
          dueDate: '2026-12-15',
          categoryId: 'cat-hogar',
          isRecurring: true,
          status: 'pending',
        },
        { id: 'bad-rem', title: 'Bad', amount: NaN, dueDate: 'not-a-date' },
      ],
    });

    expect(sanitized.transactions).toHaveLength(1);
    expect(sanitized.transactions[0].note?.length).toBe(300);
    expect(sanitized.reminders).toHaveLength(1);
  });

  it('extracts incremental deltas based on since cursor', async () => {
    await db.transactions.bulkAdd([
      makeTx({ id: 'old-tx', updatedAt: '2026-12-01T10:00:00.000Z' }),
      makeTx({ id: 'new-tx', updatedAt: '2026-12-08T15:00:00.000Z' }),
    ]);

    const delta = await extractDeltaSince('desktop-1', '2026-12-05T00:00:00.000Z');
    expect(delta.transactions.map((t) => t.id)).toEqual(['new-tx']);
    expect(assessDestructiveSync(100, 21).triggered).toBe(true);
  });
});
