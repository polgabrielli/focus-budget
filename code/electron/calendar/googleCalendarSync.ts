import crypto from 'node:crypto';
import {
  type Commitment,
  type GoogleCalendarStatus,
  type RecurrenceInterval,
  type Reminder,
} from '../../src/types';
import { type DesktopVault } from '../security/vault';
import { type GoogleOAuthManager } from './googleOAuth';

const GCAL_API_BASE = 'https://www.googleapis.com/calendar/v3';
const CALENDAR_META_VAULT_KEY = 'gcal_sync_meta_v1';
const DEDICATED_CALENDAR_NAME = 'Focus Budget · Vencimientos';

interface CalendarSyncMeta {
  calendarId: string | null;
  syncToken: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  includeCommitments: boolean;
}

export interface GoogleCalendarEventResource {
  id?: string;
  etag?: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  updated?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  recurrence?: string[];
  reminders?: {
    useDefault: boolean;
    overrides?: Array<{ method: 'popup'; minutes: number }>;
  };
  extendedProperties?: {
    private?: {
      focusBudgetId?: string;
      kind?: 'reminder' | 'commitment';
    };
  };
}

export interface CalendarSyncResult {
  updatedReminders: Reminder[];
  updatedCommitments: Commitment[];
  pushedCount: number;
  pulledCount: number;
  deletedCount: number;
  syncedAt: string;
}

function addOneDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function mapIntervalToRrule(interval?: RecurrenceInterval): string | null {
  switch (interval) {
    case 'weekly':
      return 'RRULE:FREQ=WEEKLY';
    case 'biweekly':
      return 'RRULE:FREQ=WEEKLY;INTERVAL=2';
    case 'bimonthly':
      return 'RRULE:FREQ=MONTHLY;INTERVAL=2';
    case 'yearly':
      return 'RRULE:FREQ=YEARLY';
    case 'monthly':
      return 'RRULE:FREQ=MONTHLY';
    default:
      return null;
  }
}

function buildReminderOverrides(leadDays: number[]): Array<{ method: 'popup'; minutes: number }> {
  const unique = Array.from(new Set(leadDays))
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 30)
    .sort((a, b) => b - a)
    .slice(0, 5); // Google Calendar API allows at most 5 overrides

  return unique.map((days) => ({
    method: 'popup',
    // Same-day reminder triggers at 9:00 AM (-15h from midnight UTC/local -> 540 min before day end or 0 min at 00:00)
    minutes: days === 0 ? 0 : days * 24 * 60,
  }));
}

/**
 * Strips HTML tags and control characters from external Google Calendar event text.
 */
export function sanitizeCalendarText(raw: string | undefined, maxLen = 100): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function stripFocusBudgetSummaryPrefix(summary: string): string {
  return summary
    .replace(/^(?:💳\s*Vencimiento:|✅\s*Pagado:|🤝\s*Compromiso:|✅\s*Saldado:)\s*/u, '')
    .trim();
}

/**
 * Converts a Reminder to a privacy-strict Google Calendar event:
 * NEVER includes monetary amounts or private notes.
 */
export function buildGoogleEventFromReminder(
  reminder: Reminder,
  leadDays: number[] = [7, 3, 1, 0]
): GoogleCalendarEventResource {
  const safeTitle = sanitizeCalendarText(reminder.title, 100);
  const summary =
    reminder.status === 'paid'
      ? `✅ Pagado: ${safeTitle}`
      : `💳 Vencimiento: ${safeTitle}`;

  const rrule = reminder.isRecurring
    ? mapIntervalToRrule(reminder.recurrenceInterval || 'monthly')
    : null;

  return {
    summary,
    description:
      'Recordatorio sincronizado con Focus Budget. Abrí la app para ver el detalle y registrar el pago.',
    start: { date: reminder.dueDate },
    end: { date: addOneDay(reminder.dueDate) },
    ...(rrule && reminder.status !== 'paid' ? { recurrence: [rrule] } : {}),
    reminders: {
      useDefault: false,
      overrides: reminder.status === 'paid' ? [] : buildReminderOverrides(leadDays),
    },
    extendedProperties: {
      private: {
        focusBudgetId: reminder.id,
        kind: 'reminder',
      },
    },
  };
}

/**
 * Converts a debt Commitment with dueDate to a privacy-strict Google Calendar event:
 * NEVER includes monetary amounts or private notes.
 */
export function buildGoogleEventFromCommitment(
  commitment: Commitment,
  leadDays: number[] = [3, 1, 0]
): GoogleCalendarEventResource | null {
  if (!commitment.dueDate || commitment.type !== 'debt') return null;
  const label = sanitizeCalendarText(
    commitment.counterpart ? `${commitment.counterpart} · ${commitment.title}` : commitment.title,
    100
  );
  const summary = commitment.isCompleted
    ? `✅ Saldado: ${label}`
    : `🤝 Compromiso: ${label}`;

  return {
    summary,
    description:
      'Compromiso sincronizado con Focus Budget. Abrí la app para consultar el avance y registrar pagos.',
    start: { date: commitment.dueDate },
    end: { date: addOneDay(commitment.dueDate) },
    reminders: {
      useDefault: false,
      overrides: commitment.isCompleted ? [] : buildReminderOverrides(leadDays),
    },
    extendedProperties: {
      private: {
        focusBudgetId: commitment.id,
        kind: 'commitment',
      },
    },
  };
}

function extractEventIsoDate(event: GoogleCalendarEventResource): string | null {
  if (event.start?.date && /^\d{4}-\d{2}-\d{2}$/.test(event.start.date)) {
    return event.start.date;
  }
  if (event.start?.dateTime && /^\d{4}-\d{2}-\d{2}/.test(event.start.dateTime)) {
    return event.start.dateTime.slice(0, 10);
  }
  return null;
}

/**
 * Pure helper that reconciles pulled Google Calendar events against local Reminders,
 * preserving local monetary amounts and notes untouched.
 */
export function applyPulledCalendarEvents(
  localReminders: Reminder[],
  events: GoogleCalendarEventResource[]
): { changedReminders: Reminder[]; pulledCount: number } {
  const byId = new Map(localReminders.map((r) => [r.id, r]));
  const byEventId = new Map(
    localReminders.filter((r) => r.calendarEventId).map((r) => [r.calendarEventId!, r])
  );

  const changedMap = new Map<string, Reminder>();
  let pulledCount = 0;

  for (const ev of events) {
    if (!ev.id) continue;
    const priv = ev.extendedProperties?.private;
    // Skip debt commitments in reminder pull
    if (priv?.kind === 'commitment') continue;

    const matched = (priv?.focusBudgetId ? byId.get(priv.focusBudgetId) : undefined) || byEventId.get(ev.id);
    const eventUpdatedMs = ev.updated ? Date.parse(ev.updated) : Date.now();
    const nowIso = new Date().toISOString();

    if (ev.status === 'cancelled') {
      // Only soft-delete pending reminders; never delete paid history
      if (matched && matched.status === 'pending' && !matched.deletedAt) {
        changedMap.set(matched.id, {
          ...matched,
          deletedAt: nowIso,
          updatedAt: nowIso,
          calendarSyncedAt: nowIso,
        });
        pulledCount += 1;
      }
      continue;
    }

    const dueDate = extractEventIsoDate(ev);
    const cleanTitle = stripFocusBudgetSummaryPrefix(sanitizeCalendarText(ev.summary, 100));
    if (!dueDate || !cleanTitle) continue;

    if (matched) {
      // Anti-loop guard: skip if etag matches what we already pushed
      if (ev.etag && matched.calendarEtag === ev.etag) continue;
      const localUpdatedMs = Date.parse(matched.updatedAt) || 0;
      if (eventUpdatedMs <= localUpdatedMs) continue;

      // Update ONLY date and title; strictly preserve local amount and notes
      changedMap.set(matched.id, {
        ...matched,
        title: cleanTitle,
        dueDate,
        calendarEventId: ev.id,
        calendarEtag: ev.etag || matched.calendarEtag || null,
        calendarSyncedAt: nowIso,
        updatedAt: ev.updated || nowIso,
      });
      pulledCount += 1;
    } else {
      // Brand new event created directly inside "Focus Budget · Vencimientos" calendar
      const newReminder: Reminder = {
        id: `gcal-${crypto.randomUUID()}`,
        title: cleanTitle,
        amount: 0,
        isVariableAmount: true,
        currency: 'ARS',
        dueDate,
        categoryId: 'cat-hogar',
        isRecurring: Boolean(ev.recurrence && ev.recurrence.length > 0),
        recurrenceInterval: ev.recurrence?.some((r) => r.includes('YEARLY'))
          ? 'yearly'
          : ev.recurrence?.some((r) => r.includes('WEEKLY'))
          ? 'weekly'
          : ev.recurrence && ev.recurrence.length > 0
          ? 'monthly'
          : undefined,
        recurrenceDay: parseInt(dueDate.slice(8, 10), 10) || null,
        notes: '',
        status: 'pending',
        paidDate: null,
        calendarEventId: ev.id,
        calendarEtag: ev.etag || null,
        calendarSyncedAt: nowIso,
        createdAt: nowIso,
        updatedAt: ev.updated || nowIso,
        deletedAt: null,
      };
      changedMap.set(newReminder.id, newReminder);
      pulledCount += 1;
    }
  }

  return {
    changedReminders: Array.from(changedMap.values()),
    pulledCount,
  };
}

export class GoogleCalendarSyncService {
  private readonly vault: DesktopVault;
  private readonly oauth: GoogleOAuthManager;
  private readonly fetchImpl: typeof fetch;

  constructor(
    vault: DesktopVault,
    oauth: GoogleOAuthManager,
    fetchImpl: typeof fetch = fetch
  ) {
    this.vault = vault;
    this.oauth = oauth;
    this.fetchImpl = fetchImpl;
  }

  private loadMeta(): CalendarSyncMeta {
    const raw = this.vault.getSecret(CALENDAR_META_VAULT_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as CalendarSyncMeta;
      } catch {
        // fallback
      }
    }
    return {
      calendarId: null,
      syncToken: null,
      lastSyncedAt: null,
      lastError: null,
      includeCommitments: true,
    };
  }

  private saveMeta(meta: CalendarSyncMeta): void {
    this.vault.setSecret(CALENDAR_META_VAULT_KEY, JSON.stringify(meta));
  }

  setIncludeCommitments(include: boolean): void {
    const meta = this.loadMeta();
    meta.includeCommitments = include;
    this.saveMeta(meta);
  }

  getStatus(): GoogleCalendarStatus {
    const meta = this.loadMeta();
    return {
      configured: this.oauth.isConfigured(),
      connected: this.oauth.isConnected(),
      calendarId: meta.calendarId,
      calendarName: DEDICATED_CALENDAR_NAME,
      includeCommitments: meta.includeCommitments,
      lastSyncedAt: meta.lastSyncedAt,
      lastError: meta.lastError,
    };
  }

  resetSyncState(): void {
    this.vault.deleteSecret(CALENDAR_META_VAULT_KEY);
  }

  private async gcalRequest<T>(
    accessToken: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    apiPath: string,
    body?: unknown
  ): Promise<{ status: number; data: T | null }> {
    const res = await this.fetchImpl(`${GCAL_API_BASE}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.status === 204 || res.status === 410 || res.status === 404) {
      return { status: res.status, data: null };
    }

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Google Calendar API HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }

    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  private async ensureDedicatedCalendar(accessToken: string, meta: CalendarSyncMeta): Promise<string> {
    if (meta.calendarId) {
      const check = await this.gcalRequest<{ id: string }>(
        accessToken,
        'GET',
        `/calendars/${encodeURIComponent(meta.calendarId)}`
      );
      if (check.status === 200 && check.data?.id) {
        return check.data.id;
      }
    }

    const created = await this.gcalRequest<{ id: string }>(accessToken, 'POST', '/calendars', {
      summary: DEDICATED_CALENDAR_NAME,
      description: 'Vencimientos y compromisos sincronizados por Focus Budget (sin montos ni notas).',
    });

    if (!created.data?.id) {
      throw new Error('No se pudo crear el calendario dedicado en Google Calendar.');
    }

    meta.calendarId = created.data.id;
    meta.syncToken = null;
    this.saveMeta(meta);
    return created.data.id;
  }

  /**
   * Executes bidirectional sync:
   * 1. Push local Reminder & debt Commitment changes to "Focus Budget · Vencimientos" (no amounts/notes)
   * 2. Pull incremental changes from Google Calendar using syncToken
   */
  async syncAll(params: {
    reminders: Reminder[];
    commitments: Commitment[];
    leadDays?: number[];
  }): Promise<CalendarSyncResult> {
    const meta = this.loadMeta();
    const leadDays = params.leadDays ?? [7, 3, 1, 0];

    try {
      const accessToken = await this.oauth.getValidAccessToken();
      const calendarId = await this.ensureDedicatedCalendar(accessToken, meta);
      const encodedCal = encodeURIComponent(calendarId);
      const nowIso = new Date().toISOString();

      let pushedCount = 0;
      let deletedCount = 0;
      const updatedRemindersMap = new Map<string, Reminder>();
      const updatedCommitmentsMap = new Map<string, Commitment>();

      // 1. Push Reminders
      for (const rem of params.reminders) {
        const lastSyncedMs = rem.calendarSyncedAt ? Date.parse(rem.calendarSyncedAt) : 0;
        const updatedMs = Date.parse(rem.updatedAt) || 0;
        const needsPush = !rem.calendarEventId || updatedMs > lastSyncedMs;

        if (rem.deletedAt) {
          if (rem.calendarEventId && updatedMs > lastSyncedMs) {
            await this.gcalRequest(
              accessToken,
              'DELETE',
              `/calendars/${encodedCal}/events/${encodeURIComponent(rem.calendarEventId)}`
            );
            updatedRemindersMap.set(rem.id, {
              ...rem,
              calendarEventId: null,
              calendarEtag: null,
              calendarSyncedAt: nowIso,
            });
            deletedCount += 1;
          }
          continue;
        }

        if (!needsPush) continue;

        const body = buildGoogleEventFromReminder(rem, leadDays);
        const res = rem.calendarEventId
          ? await this.gcalRequest<GoogleCalendarEventResource>(
              accessToken,
              'PUT',
              `/calendars/${encodedCal}/events/${encodeURIComponent(rem.calendarEventId)}`,
              body
            )
          : await this.gcalRequest<GoogleCalendarEventResource>(
              accessToken,
              'POST',
              `/calendars/${encodedCal}/events`,
              body
            );

        if (res.data?.id) {
          updatedRemindersMap.set(rem.id, {
            ...rem,
            calendarEventId: res.data.id,
            calendarEtag: res.data.etag || null,
            calendarSyncedAt: nowIso,
          });
          pushedCount += 1;
        }
      }

      // 2. Push Debt Commitments (if enabled)
      if (meta.includeCommitments) {
        for (const comm of params.commitments) {
          if (comm.type !== 'debt' || !comm.dueDate) continue;
          const lastSyncedMs = comm.calendarSyncedAt ? Date.parse(comm.calendarSyncedAt) : 0;
          const updatedMs = Date.parse(comm.updatedAt) || 0;

          if (comm.deletedAt) {
            if (comm.calendarEventId && updatedMs > lastSyncedMs) {
              await this.gcalRequest(
                accessToken,
                'DELETE',
                `/calendars/${encodedCal}/events/${encodeURIComponent(comm.calendarEventId)}`
              );
              updatedCommitmentsMap.set(comm.id, {
                ...comm,
                calendarEventId: null,
                calendarEtag: null,
                calendarSyncedAt: nowIso,
              });
              deletedCount += 1;
            }
            continue;
          }

          if (comm.calendarEventId && updatedMs <= lastSyncedMs) continue;
          const body = buildGoogleEventFromCommitment(comm, leadDays);
          if (!body) continue;

          const res = comm.calendarEventId
            ? await this.gcalRequest<GoogleCalendarEventResource>(
                accessToken,
                'PUT',
                `/calendars/${encodedCal}/events/${encodeURIComponent(comm.calendarEventId)}`,
                body
              )
            : await this.gcalRequest<GoogleCalendarEventResource>(
                accessToken,
                'POST',
                `/calendars/${encodedCal}/events`,
                body
              );

          if (res.data?.id) {
            updatedCommitmentsMap.set(comm.id, {
              ...comm,
              calendarEventId: res.data.id,
              calendarEtag: res.data.etag || null,
              calendarSyncedAt: nowIso,
            });
            pushedCount += 1;
          }
        }
      }

      // 3. Pull incremental changes from Google Calendar
      const query = meta.syncToken
        ? `?syncToken=${encodeURIComponent(meta.syncToken)}&showDeleted=true`
        : `?singleEvents=false&showDeleted=true`;

      let pullRes = await this.gcalRequest<{
        items?: GoogleCalendarEventResource[];
        nextSyncToken?: string;
      }>(accessToken, 'GET', `/calendars/${encodedCal}/events${query}`);

      // HTTP 410 Gone -> syncToken invalidated by Google, fallback to full list
      if (pullRes.status === 410) {
        meta.syncToken = null;
        pullRes = await this.gcalRequest<{
          items?: GoogleCalendarEventResource[];
          nextSyncToken?: string;
        }>(accessToken, 'GET', `/calendars/${encodedCal}/events?singleEvents=false&showDeleted=true`);
      }

      const mergedLocalForPull = params.reminders.map(
        (r) => updatedRemindersMap.get(r.id) || r
      );
      const { changedReminders, pulledCount } = applyPulledCalendarEvents(
        mergedLocalForPull,
        pullRes.data?.items || []
      );

      for (const pulled of changedReminders) {
        updatedRemindersMap.set(pulled.id, pulled);
      }

      meta.syncToken = pullRes.data?.nextSyncToken || meta.syncToken;
      meta.lastSyncedAt = nowIso;
      meta.lastError = null;
      this.saveMeta(meta);

      return {
        updatedReminders: Array.from(updatedRemindersMap.values()),
        updatedCommitments: Array.from(updatedCommitmentsMap.values()),
        pushedCount,
        pulledCount,
        deletedCount,
        syncedAt: nowIso,
      };
    } catch (err: unknown) {
      meta.lastError = err instanceof Error ? err.message : String(err);
      this.saveMeta(meta);
      throw err;
    }
  }
}
