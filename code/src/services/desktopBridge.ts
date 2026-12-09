import { type FocusDesktopBridge } from '../../electron/preload';
import { db } from '../db/db';
import { type Commitment, type Reminder } from '../types';

export function getDesktopBridge(): FocusDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.focusDesktop ?? null;
}

export function isElectronDesktop(): boolean {
  return Boolean(getDesktopBridge()?.isDesktop);
}

/**
 * Triggers bidirectional Google Calendar sync via Electron Main process and persists
 * returned reminder/commitment updates atomically into Dexie.
 */
export async function runDesktopCalendarSync(leadDays: number[]): Promise<{
  pushedCount: number;
  pulledCount: number;
  deletedCount: number;
  syncedAt: string;
}> {
  const bridge = getDesktopBridge();
  if (!bridge) {
    throw new Error('La sincronización directa con Google Calendar está disponible en Focus Budget Desktop.');
  }

  const [reminders, commitments] = await Promise.all([
    db.reminders.toArray(),
    db.commitments.toArray(),
  ]);

  const res = await bridge.calendar.syncNow({
    reminders,
    commitments,
    leadDays,
  });

  if (res.updatedReminders.length > 0 || res.updatedCommitments.length > 0) {
    await db.transaction('rw', [db.reminders, db.commitments], async () => {
      if (res.updatedReminders.length > 0) {
        await db.reminders.bulkPut(res.updatedReminders as Reminder[]);
      }
      if (res.updatedCommitments.length > 0) {
        await db.commitments.bulkPut(res.updatedCommitments as Commitment[]);
      }
    });
  }

  return {
    pushedCount: res.pushedCount,
    pulledCount: res.pulledCount,
    deletedCount: res.deletedCount,
    syncedAt: res.syncedAt,
  };
}
