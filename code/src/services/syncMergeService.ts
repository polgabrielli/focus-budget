import { db } from '../db/db';
import {
  type Category,
  type Commitment,
  type MonthBalanceAnchor,
  type RecurrenceInterval,
  type Reminder,
  type SyncMergeStats,
  type SyncPayloadDelta,
  type Transaction,
} from '../types';

const VALID_RECURRENCE_INTERVALS: RecurrenceInterval[] = [
  'weekly',
  'biweekly',
  'monthly',
  'bimonthly',
  'yearly',
];

const DESTRUCTIVE_DELETION_RATIO_THRESHOLD = 0.25;
const DESTRUCTIVE_DELETION_COUNT_THRESHOLD = 20;

export interface MergeCollectionResult<T> {
  toPut: T[];
  added: number;
  updated: number;
  deleted: number;
  conflictsResolved: number;
}

export interface DestructiveAssessment {
  triggered: boolean;
  proposedDeletions: number;
  totalLocalActive: number;
  deletionRatio: number;
}

export interface ApplyDeltaResult {
  applied: boolean;
  stats: SyncMergeStats;
  destructiveGuard: DestructiveAssessment;
}

function stableTieBreaker(record: unknown): string {
  // Deterministic canonical serialization for identical-timestamp tie breaking
  if (!record || typeof record !== 'object') return String(record ?? '');
  const entries = Object.entries(record as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${JSON.stringify(v)}`);
  return entries.join('|');
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Pure deterministic Last-Write-Wins (LWW) merge for any syncable entity collection.
 * Preserves soft-delete tombstones (`deletedAt`) and resolves identical timestamps
 * deterministically so both devices converge to the exact same state.
 */
export function mergeRecordSets<T extends { updatedAt?: string; deletedAt?: string | null }>(
  localRecords: T[],
  remoteRecords: T[],
  getKey: (item: T) => string
): MergeCollectionResult<T> {
  const localMap = new Map<string, T>();
  for (const item of localRecords) {
    localMap.set(getKey(item), item);
  }

  const toPut: T[] = [];
  let added = 0;
  let updated = 0;
  let deleted = 0;
  let conflictsResolved = 0;

  for (const remote of remoteRecords) {
    const key = getKey(remote);
    const local = localMap.get(key);

    if (!local) {
      toPut.push(remote);
      if (remote.deletedAt) {
        deleted += 1;
      } else {
        added += 1;
      }
      continue;
    }

    const localTs = parseTimestampMs(local.updatedAt);
    const remoteTs = parseTimestampMs(remote.updatedAt);

    let remoteWins = false;
    if (remoteTs > localTs) {
      remoteWins = true;
    } else if (remoteTs === localTs) {
      const localCanon = stableTieBreaker(local);
      const remoteCanon = stableTieBreaker(remote);
      if (localCanon !== remoteCanon) {
        remoteWins = remoteCanon > localCanon;
        conflictsResolved += 1;
      }
    }

    if (remoteWins) {
      toPut.push(remote);
      const wasActive = !local.deletedAt;
      const nowDeleted = Boolean(remote.deletedAt);
      if (wasActive && nowDeleted) {
        deleted += 1;
      } else {
        updated += 1;
      }
      if (remoteTs > localTs && localTs > 0) {
        conflictsResolved += 1;
      }
    }
  }

  return { toPut, added, updated, deleted, conflictsResolved };
}

/**
 * Strictly validates and sanitizes an incoming remote delta payload to prevent
 * malformed records, prototype pollution, or oversized fields from entering IndexedDB.
 */
export function sanitizeSyncDelta(raw: unknown): SyncPayloadDelta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Delta de sincronización inválido.');
  }

  const src = raw as Record<string, unknown>;
  const nowIso = new Date().toISOString();

  const safeCategories: Category[] = Array.isArray(src.categories)
    ? src.categories
        .filter(
          (c): c is Record<string, unknown> =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof (c as Record<string, unknown>).id === 'string' &&
            ((c as Record<string, unknown>).id as string).trim().length > 0 &&
            typeof (c as Record<string, unknown>).name === 'string' &&
            ((c as Record<string, unknown>).name as string).trim().length > 0 &&
            ((c as Record<string, unknown>).type === 'expense' ||
              (c as Record<string, unknown>).type === 'income')
        )
        .map((c, idx) => ({
          id: String(c.id).trim().slice(0, 64),
          name: String(c.name).trim().slice(0, 60),
          type: c.type === 'income' ? 'income' : 'expense',
          icon:
            typeof c.icon === 'string' && c.icon.trim()
              ? c.icon.trim().slice(0, 40)
              : 'Tag',
          color:
            typeof c.color === 'string' && /^#[0-9A-Fa-f]{3,8}$/.test(c.color.trim())
              ? c.color.trim()
              : '#6366F1',
          description: typeof c.description === 'string' ? c.description.slice(0, 200) : '',
          subTags: Array.isArray(c.subTags)
            ? c.subTags
                .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
                .map((t) => t.trim().slice(0, 40))
                .slice(0, 30)
            : undefined,
          isSystem: Boolean(c.isSystem),
          sortOrder:
            typeof c.sortOrder === 'number' && Number.isFinite(c.sortOrder)
              ? c.sortOrder
              : idx + 1,
          updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : nowIso,
          deletedAt: typeof c.deletedAt === 'string' ? c.deletedAt : null,
        }))
    : [];

  const safeTransactions: Transaction[] = Array.isArray(src.transactions)
    ? src.transactions
        .filter(
          (t): t is Record<string, unknown> =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof (t as Record<string, unknown>).id === 'string' &&
            ((t as Record<string, unknown>).id as string).trim().length > 0 &&
            typeof (t as Record<string, unknown>).amount === 'number' &&
            Number.isFinite((t as Record<string, unknown>).amount as number) &&
            ((t as Record<string, unknown>).amount as number) >= 0 &&
            typeof (t as Record<string, unknown>).categoryId === 'string' &&
            ((t as Record<string, unknown>).categoryId as string).trim().length > 0 &&
            typeof (t as Record<string, unknown>).date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test((t as Record<string, unknown>).date as string)
        )
        .map((t) => ({
          id: String(t.id).trim().slice(0, 64),
          amount: t.amount as number,
          type: t.type === 'income' ? 'income' : 'expense',
          categoryId: String(t.categoryId).trim().slice(0, 64),
          subTag: typeof t.subTag === 'string' ? t.subTag.trim().slice(0, 60) : null,
          note: typeof t.note === 'string' ? t.note.slice(0, 300) : '',
          currency: t.currency === 'USD' ? 'USD' : 'ARS',
          exchangeRate:
            typeof t.exchangeRate === 'number' &&
            Number.isFinite(t.exchangeRate) &&
            t.exchangeRate > 0
              ? t.exchangeRate
              : 1400,
          date: String(t.date),
          commitmentId:
            typeof t.commitmentId === 'string' ? t.commitmentId.trim().slice(0, 64) : null,
          reminderId:
            typeof t.reminderId === 'string' ? t.reminderId.trim().slice(0, 64) : null,
          createdAt: typeof t.createdAt === 'string' ? t.createdAt : nowIso,
          updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : nowIso,
          deletedAt: typeof t.deletedAt === 'string' ? t.deletedAt : null,
        }))
    : [];

  const safeCommitments: Commitment[] = Array.isArray(src.commitments)
    ? src.commitments
        .filter(
          (c): c is Record<string, unknown> =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof (c as Record<string, unknown>).id === 'string' &&
            ((c as Record<string, unknown>).id as string).trim().length > 0 &&
            typeof (c as Record<string, unknown>).title === 'string' &&
            ((c as Record<string, unknown>).title as string).trim().length > 0 &&
            typeof (c as Record<string, unknown>).totalAmount === 'number' &&
            Number.isFinite((c as Record<string, unknown>).totalAmount as number) &&
            ((c as Record<string, unknown>).totalAmount as number) >= 0 &&
            typeof (c as Record<string, unknown>).paidAmount === 'number' &&
            Number.isFinite((c as Record<string, unknown>).paidAmount as number) &&
            ((c as Record<string, unknown>).paidAmount as number) >= 0
        )
        .map((c) => {
          const totalAmount = c.totalAmount as number;
          const paidAmount = Math.min(totalAmount, c.paidAmount as number);
          return {
            id: String(c.id).trim().slice(0, 64),
            title: String(c.title).trim().slice(0, 100),
            counterpart:
              typeof c.counterpart === 'string' ? c.counterpart.trim().slice(0, 80) : '',
            type: c.type === 'credit' ? 'credit' : 'debt',
            totalAmount,
            paidAmount,
            installmentsTotal:
              typeof c.installmentsTotal === 'number' &&
              Number.isFinite(c.installmentsTotal) &&
              c.installmentsTotal > 0
                ? Math.floor(c.installmentsTotal)
                : undefined,
            installmentsPaid:
              typeof c.installmentsPaid === 'number' &&
              Number.isFinite(c.installmentsPaid) &&
              c.installmentsPaid >= 0
                ? Math.floor(c.installmentsPaid)
                : undefined,
            currency: c.currency === 'USD' ? 'USD' : 'ARS',
            dueDate:
              typeof c.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dueDate)
                ? c.dueDate
                : null,
            notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
            isCompleted: Boolean(c.isCompleted) || paidAmount >= totalAmount,
            calendarEventId:
              typeof c.calendarEventId === 'string' ? c.calendarEventId.slice(0, 128) : null,
            calendarEtag:
              typeof c.calendarEtag === 'string' ? c.calendarEtag.slice(0, 128) : null,
            calendarSyncedAt:
              typeof c.calendarSyncedAt === 'string' ? c.calendarSyncedAt : null,
            createdAt: typeof c.createdAt === 'string' ? c.createdAt : nowIso,
            updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : nowIso,
            deletedAt: typeof c.deletedAt === 'string' ? c.deletedAt : null,
          };
        })
    : [];

  const safeReminders: Reminder[] = Array.isArray(src.reminders)
    ? src.reminders
        .filter(
          (r): r is Record<string, unknown> =>
            Boolean(r) &&
            typeof r === 'object' &&
            typeof (r as Record<string, unknown>).id === 'string' &&
            ((r as Record<string, unknown>).id as string).trim().length > 0 &&
            typeof (r as Record<string, unknown>).title === 'string' &&
            ((r as Record<string, unknown>).title as string).trim().length > 0 &&
            typeof (r as Record<string, unknown>).amount === 'number' &&
            Number.isFinite((r as Record<string, unknown>).amount as number) &&
            ((r as Record<string, unknown>).amount as number) >= 0 &&
            typeof (r as Record<string, unknown>).dueDate === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test((r as Record<string, unknown>).dueDate as string)
        )
        .map((r) => ({
          id: String(r.id).trim().slice(0, 64),
          title: String(r.title).trim().slice(0, 100),
          amount: r.amount as number,
          isVariableAmount: Boolean(r.isVariableAmount || r.amount === 0),
          currency: r.currency === 'USD' ? 'USD' : 'ARS',
          dueDate: String(r.dueDate),
          categoryId:
            typeof r.categoryId === 'string' && r.categoryId.trim()
              ? r.categoryId.trim().slice(0, 64)
              : 'cat-hogar',
          isRecurring: Boolean(r.isRecurring),
          recurrenceInterval:
            typeof r.recurrenceInterval === 'string' &&
            VALID_RECURRENCE_INTERVALS.includes(r.recurrenceInterval as RecurrenceInterval)
              ? (r.recurrenceInterval as RecurrenceInterval)
              : r.isRecurring
              ? 'monthly'
              : undefined,
          recurrenceDay:
            typeof r.recurrenceDay === 'number' &&
            Number.isFinite(r.recurrenceDay) &&
            r.recurrenceDay >= 1 &&
            r.recurrenceDay <= 31
              ? Math.floor(r.recurrenceDay)
              : null,
          notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : '',
          status: r.status === 'paid' ? 'paid' : 'pending',
          paidDate: typeof r.paidDate === 'string' ? r.paidDate : null,
          calendarEventId:
            typeof r.calendarEventId === 'string' ? r.calendarEventId.slice(0, 128) : null,
          calendarEtag:
            typeof r.calendarEtag === 'string' ? r.calendarEtag.slice(0, 128) : null,
          calendarSyncedAt:
            typeof r.calendarSyncedAt === 'string' ? r.calendarSyncedAt : null,
          createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowIso,
          updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : nowIso,
          deletedAt: typeof r.deletedAt === 'string' ? r.deletedAt : null,
        }))
    : [];

  const safeMonthBalances: MonthBalanceAnchor[] = Array.isArray(src.monthBalances)
    ? src.monthBalances
        .filter(
          (b): b is Record<string, unknown> =>
            Boolean(b) &&
            typeof b === 'object' &&
            typeof (b as Record<string, unknown>).month === 'string' &&
            /^\d{4}-\d{2}$/.test((b as Record<string, unknown>).month as string) &&
            typeof (b as Record<string, unknown>).openingBalance === 'number' &&
            Number.isFinite((b as Record<string, unknown>).openingBalance as number)
        )
        .map((b) => ({
          month: String(b.month),
          openingBalance: Math.round((b.openingBalance as number) * 100) / 100,
          currency: b.currency === 'USD' ? 'USD' : 'ARS',
          mode: b.mode === 'calibrated' ? 'calibrated' : 'manual',
          note: typeof b.note === 'string' ? b.note.slice(0, 200) : '',
          updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : nowIso,
          deletedAt: typeof b.deletedAt === 'string' ? b.deletedAt : null,
        }))
    : [];

  return {
    schemaVersion: 4,
    deviceId: typeof src.deviceId === 'string' ? src.deviceId.slice(0, 64) : 'unknown',
    generatedAt: typeof src.generatedAt === 'string' ? src.generatedAt : nowIso,
    since: typeof src.since === 'string' ? src.since : null,
    transactions: safeTransactions,
    categories: safeCategories,
    commitments: safeCommitments,
    reminders: safeReminders,
    monthBalances: safeMonthBalances,
  };
}

/**
 * Extracts all records modified (or soft-deleted) since `sinceIso` (or full snapshot if null).
 */
export async function extractDeltaSince(
  deviceId: string,
  sinceIso: string | null
): Promise<SyncPayloadDelta> {
  const sinceMs = sinceIso ? parseTimestampMs(sinceIso) : 0;
  const matchesSince = (updatedAt?: string) => !sinceIso || parseTimestampMs(updatedAt) >= sinceMs;

  const [transactions, categories, commitments, reminders, monthBalances] = await Promise.all([
    db.transactions.filter((t) => matchesSince(t.updatedAt)).toArray(),
    db.categories.filter((c) => matchesSince(c.updatedAt)).toArray(),
    db.commitments.filter((c) => matchesSince(c.updatedAt)).toArray(),
    db.reminders.filter((r) => matchesSince(r.updatedAt)).toArray(),
    db.monthBalances.filter((b) => matchesSince(b.updatedAt)).toArray(),
  ]);

  return {
    schemaVersion: 4,
    deviceId,
    generatedAt: new Date().toISOString(),
    since: sinceIso,
    transactions,
    categories,
    commitments,
    reminders,
    monthBalances,
  };
}

/**
 * Evaluates whether a proposed merge triggers the Destructive Sync Guard
 * (protects against a compromised or wiped peer deleting >25% or >20 active records).
 */
export function assessDestructiveSync(
  totalLocalActive: number,
  proposedDeletions: number
): DestructiveAssessment {
  const deletionRatio = totalLocalActive > 0 ? proposedDeletions / totalLocalActive : 0;
  const triggered =
    proposedDeletions > DESTRUCTIVE_DELETION_COUNT_THRESHOLD ||
    (totalLocalActive >= 8 && deletionRatio > DESTRUCTIVE_DELETION_RATIO_THRESHOLD);

  return {
    triggered,
    proposedDeletions,
    totalLocalActive,
    deletionRatio,
  };
}

/**
 * Applies a remote delta atomically into IndexedDB using deterministic LWW merge.
 * Unless `allowDestructive` is true, pauses and returns `applied: false` if the
 * Destructive Sync Guard trips.
 */
export async function applyRemoteDelta(
  rawRemote: unknown,
  options: { allowDestructive?: boolean } = {}
): Promise<ApplyDeltaResult> {
  const remote = sanitizeSyncDelta(rawRemote);

  const [localTxs, localCats, localComms, localRems, localAnchors] = await Promise.all([
    db.transactions.toArray(),
    db.categories.toArray(),
    db.commitments.toArray(),
    db.reminders.toArray(),
    db.monthBalances.toArray(),
  ]);

  const txMerge = mergeRecordSets(localTxs, remote.transactions, (t) => t.id);
  const catMerge = mergeRecordSets(localCats, remote.categories, (c) => c.id);
  const commMerge = mergeRecordSets(localComms, remote.commitments, (c) => c.id);
  const remMerge = mergeRecordSets(localRems, remote.reminders, (r) => r.id);
  const anchorMerge = mergeRecordSets(localAnchors, remote.monthBalances, (b) => b.month);

  const totalLocalActive =
    localTxs.filter((t) => !t.deletedAt).length +
    localComms.filter((c) => !c.deletedAt).length +
    localRems.filter((r) => !r.deletedAt).length +
    localAnchors.filter((b) => !b.deletedAt).length;

  const proposedDeletions =
    txMerge.deleted + commMerge.deleted + remMerge.deleted + anchorMerge.deleted;

  const destructiveGuard = assessDestructiveSync(totalLocalActive, proposedDeletions);

  const stats: SyncMergeStats = {
    added:
      txMerge.added + catMerge.added + commMerge.added + remMerge.added + anchorMerge.added,
    updated:
      txMerge.updated +
      catMerge.updated +
      commMerge.updated +
      remMerge.updated +
      anchorMerge.updated,
    deleted:
      txMerge.deleted +
      catMerge.deleted +
      commMerge.deleted +
      remMerge.deleted +
      anchorMerge.deleted,
    conflictsResolved:
      txMerge.conflictsResolved +
      catMerge.conflictsResolved +
      commMerge.conflictsResolved +
      remMerge.conflictsResolved +
      anchorMerge.conflictsResolved,
  };

  if (destructiveGuard.triggered && !options.allowDestructive) {
    return {
      applied: false,
      stats,
      destructiveGuard,
    };
  }

  await db.transaction(
    'rw',
    [db.transactions, db.categories, db.commitments, db.reminders, db.monthBalances],
    async () => {
      if (catMerge.toPut.length > 0) await db.categories.bulkPut(catMerge.toPut);
      if (txMerge.toPut.length > 0) await db.transactions.bulkPut(txMerge.toPut);
      if (commMerge.toPut.length > 0) await db.commitments.bulkPut(commMerge.toPut);
      if (remMerge.toPut.length > 0) await db.reminders.bulkPut(remMerge.toPut);
      if (anchorMerge.toPut.length > 0) await db.monthBalances.bulkPut(anchorMerge.toPut);
    }
  );

  return {
    applied: true,
    stats,
    destructiveGuard,
  };
}
