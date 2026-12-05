import {
  type Commitment,
  type CurrencyCode,
  type NotificationSettings,
  type Reminder,
} from '../types';
import { calculateDueUrgency } from './calendarService';

export interface DueAlert {
  id: string;
  sourceId: string;
  kind: 'reminder' | 'commitment';
  title: string;
  subtitle?: string;
  dueDate: string;
  daysDiff: number;
  urgency: 'expired' | 'today' | 'tomorrow' | 'soon' | 'normal' | 'distant';
  amount: number;
  currency: CurrencyCode;
  isVariableAmount?: boolean;
}

export type NotificationPermissionState = NotificationPermission | 'unsupported';

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  leadDays: [7, 3, 1, 0],
  includeCommitments: true,
};

const STORAGE_KEY_SETTINGS = 'focus_budget_notification_settings_v1';
const STORAGE_KEY_SENT_LOG = 'focus_budget_notifications_sent_v1';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.Notification !== 'undefined';
}

export function getNotificationPermission(): NotificationPermissionState {
  if (!isNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return getNotificationPermission();
  }
}

export function loadNotificationSettings(): NotificationSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return { ...DEFAULT_NOTIFICATION_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<NotificationSettings>;
    const validLeadDays = Array.isArray(parsed.leadDays)
      ? parsed.leadDays
          .filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 30)
          .sort((a, b) => b - a)
      : DEFAULT_NOTIFICATION_SETTINGS.leadDays;

    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_NOTIFICATION_SETTINGS.enabled,
      leadDays: validLeadDays.length > 0 ? validLeadDays : [0],
      includeCommitments:
        typeof parsed.includeCommitments === 'boolean'
          ? parsed.includeCommitments
          : DEFAULT_NOTIFICATION_SETTINGS.includeCommitments,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  }
}

export function saveNotificationSettings(settings: NotificationSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

function getTodayKey(referenceDate?: Date): string {
  const now = referenceDate || new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildUpcomingAlerts(
  reminders: Reminder[],
  commitments: Commitment[],
  settings: NotificationSettings,
  referenceDate?: Date
): DueAlert[] {
  const maxLead = settings.leadDays.length > 0 ? Math.max(...settings.leadDays) : 7;
  const alerts: DueAlert[] = [];

  for (const r of reminders) {
    if (r.status !== 'pending' || r.deletedAt || !r.dueDate) continue;
    const { daysDiff, urgency } = calculateDueUrgency(r.dueDate, referenceDate);
    if (daysDiff <= maxLead) {
      alerts.push({
        id: `reminder:${r.id}`,
        sourceId: r.id,
        kind: 'reminder',
        title: r.title,
        dueDate: r.dueDate,
        daysDiff,
        urgency,
        amount: r.amount,
        currency: r.currency,
        isVariableAmount: Boolean(r.isVariableAmount || r.amount <= 0),
      });
    }
  }

  if (settings.includeCommitments) {
    for (const c of commitments) {
      if (c.type !== 'debt' || c.isCompleted || c.deletedAt || !c.dueDate) continue;
      const remaining = Math.max(0, c.totalAmount - c.paidAmount);
      if (remaining <= 0) continue;
      const { daysDiff, urgency } = calculateDueUrgency(c.dueDate, referenceDate);
      if (daysDiff <= maxLead) {
        alerts.push({
          id: `commitment:${c.id}`,
          sourceId: c.id,
          kind: 'commitment',
          title: `${c.counterpart} · ${c.title}`,
          subtitle: c.counterpart,
          dueDate: c.dueDate,
          daysDiff,
          urgency,
          amount: remaining,
          currency: c.currency,
          isVariableAmount: false,
        });
      }
    }
  }

  return alerts.sort((a, b) => a.daysDiff - b.daysDiff);
}

export function shouldNotifyForDaysDiff(daysDiff: number, leadDays: number[]): boolean {
  if (daysDiff <= 0) return true;
  return leadDays.includes(daysDiff);
}

export function formatAlertAmountLabel(alert: DueAlert): string {
  const symbol = alert.currency === 'ARS' ? '$' : 'US$';
  if (alert.isVariableAmount && alert.amount <= 0) {
    return 'Monto variable (a confirmar)';
  }
  const formatted = `${symbol} ${alert.amount.toLocaleString('es-AR')}`;
  return alert.isVariableAmount ? `~ ${formatted} (variable)` : formatted;
}

export function formatNotificationContent(alert: DueAlert): { title: string; body: string } {
  const amountLabel = formatAlertAmountLabel(alert);
  const prefix = alert.kind === 'commitment' ? 'Deuda' : 'Vencimiento';

  if (alert.daysDiff < 0) {
    const abs = Math.abs(alert.daysDiff);
    return {
      title: `${prefix} pendiente: ${alert.title}`,
      body: `Venció hace ${abs} ${abs === 1 ? 'día' : 'días'} · ${amountLabel}. Tocá para ponerlo al día.`,
    };
  }

  if (alert.daysDiff === 0) {
    return {
      title: `Hoy vence: ${alert.title}`,
      body: `${amountLabel}. Tocá para marcarlo como pago en Focus Budget.`,
    };
  }

  if (alert.daysDiff === 1) {
    return {
      title: `Mañana vence: ${alert.title}`,
      body: `${amountLabel}. Te avisamos con tiempo para que no se te pase.`,
    };
  }

  return {
    title: `En ${alert.daysDiff} días: ${alert.title}`,
    body: `${amountLabel} · Fecha límite ${alert.dueDate}.`,
  };
}

function loadSentLog(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SENT_LOG);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveSentLog(log: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Keep only recent entries (last 50)
    const entries = Object.entries(log);
    const trimmed = entries.length > 50 ? Object.fromEntries(entries.slice(-50)) : log;
    window.localStorage.setItem(STORAGE_KEY_SENT_LOG, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
}

async function showNativeNotification(
  title: string,
  body: string,
  tag: string,
  targetHash: string
): Promise<boolean> {
  if (getNotificationPermission() !== 'granted') return false;

  const options: NotificationOptions = {
    body,
    tag,
    icon: './icon.svg',
    badge: './icon.svg',
    data: { url: `./${targetHash}` },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor
  }

  try {
    const notif = new window.Notification(title, options);
    notif.onclick = () => {
      window.focus();
      window.location.hash = targetHash;
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function updateAppBadge(urgentCount: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };

  try {
    if (urgentCount > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(urgentCount);
    } else if (urgentCount === 0 && typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge();
    }
  } catch {
    // Ignore badge errors on unsupported platforms
  }
}

export async function dispatchDueNotifications(
  alerts: DueAlert[],
  settings: NotificationSettings,
  referenceDate?: Date
): Promise<number> {
  const urgentCount = alerts.filter((a) => a.daysDiff <= 1).length;
  updateAppBadge(urgentCount);

  if (!settings.enabled || getNotificationPermission() !== 'granted') {
    return 0;
  }

  const todayKey = getTodayKey(referenceDate);
  const sentLog = loadSentLog();
  let dispatched = 0;

  for (const alert of alerts) {
    if (!shouldNotifyForDaysDiff(alert.daysDiff, settings.leadDays)) continue;

    const dedupeKey = `${alert.id}|${alert.dueDate}|${todayKey}`;
    if (sentLog[dedupeKey]) continue;

    const { title, body } = formatNotificationContent(alert);
    const targetHash = alert.kind === 'commitment' ? '#compromisos' : '#radar';
    const sent = await showNativeNotification(title, body, dedupeKey, targetHash);

    if (sent) {
      sentLog[dedupeKey] = todayKey;
      dispatched += 1;
    }
  }

  if (dispatched > 0) {
    saveSentLog(sentLog);
  }

  return dispatched;
}

export async function sendTestNotification(): Promise<boolean> {
  if (getNotificationPermission() !== 'granted') return false;
  return showNativeNotification(
    'Focus Budget · Avisos activos',
    'Así te vamos a avisar antes de cada vencimiento y compromiso para que no se te pase nada.',
    `focus-budget-test-${Date.now()}`,
    '#radar'
  );
}
