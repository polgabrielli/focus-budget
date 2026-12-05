import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildUpcomingAlerts,
  shouldNotifyForDaysDiff,
  formatNotificationContent,
  dispatchDueNotifications,
  DEFAULT_NOTIFICATION_SETTINGS,
  loadNotificationSettings,
  saveNotificationSettings,
} from '../notificationService';
import { type Commitment, type Reminder } from '../../types';

describe('notificationService', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const makeReminder = (overrides: Partial<Reminder> = {}): Reminder => ({
    id: 'rem-1',
    title: 'Edenor Luz',
    amount: 0,
    isVariableAmount: true,
    currency: 'ARS',
    dueDate: '2026-12-08',
    categoryId: 'cat-hogar',
    isRecurring: true,
    recurrenceInterval: 'bimonthly',
    status: 'pending',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  });

  const makeCommitment = (overrides: Partial<Commitment> = {}): Commitment => ({
    id: 'comm-1',
    title: 'Préstamo alquiler',
    counterpart: 'Mamá',
    type: 'debt',
    totalAmount: 100000,
    paidAmount: 40000,
    currency: 'ARS',
    dueDate: '2026-12-06',
    isCompleted: false,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...overrides,
  });

  it('builds upcoming alerts sorted by urgency across reminders and debt due dates', () => {
    const refDate = new Date('2026-12-05T12:00:00');
    const reminders = [
      makeReminder({ id: 'r-3d', title: 'Gas Metrogas', dueDate: '2026-12-08' }),
      makeReminder({ id: 'r-far', title: 'Dominio anual', dueDate: '2026-12-25' }),
      makeReminder({ id: 'r-today', title: 'Expensas', dueDate: '2026-12-05', amount: 85000, isVariableAmount: false }),
    ];
    const commitments = [
      makeCommitment({ id: 'c-1d', counterpart: 'Juan', title: 'Cena', dueDate: '2026-12-06' }),
    ];

    const alerts = buildUpcomingAlerts(reminders, commitments, DEFAULT_NOTIFICATION_SETTINGS, refDate);

    expect(alerts).toHaveLength(3);
    expect(alerts[0].sourceId).toBe('r-today');
    expect(alerts[0].daysDiff).toBe(0);
    expect(alerts[1].sourceId).toBe('c-1d');
    expect(alerts[1].kind).toBe('commitment');
    expect(alerts[1].amount).toBe(60000); // remaining balance
    expect(alerts[2].sourceId).toBe('r-3d');
    expect(alerts[2].isVariableAmount).toBe(true);
  });

  it('respects includeCommitments=false when building alerts', () => {
    const refDate = new Date('2026-12-05T12:00:00');
    const alerts = buildUpcomingAlerts(
      [],
      [makeCommitment({ dueDate: '2026-12-06' })],
      { ...DEFAULT_NOTIFICATION_SETTINGS, includeCommitments: false },
      refDate
    );
    expect(alerts).toHaveLength(0);
  });

  it('matches lead days and always notifies on day 0 or overdue', () => {
    expect(shouldNotifyForDaysDiff(-2, [7, 3, 1, 0])).toBe(true);
    expect(shouldNotifyForDaysDiff(0, [3, 1])).toBe(true);
    expect(shouldNotifyForDaysDiff(3, [7, 3, 1, 0])).toBe(true);
    expect(shouldNotifyForDaysDiff(5, [7, 3, 1, 0])).toBe(false);
  });

  it('formats variable-amount notifications clearly without showing "$ 0"', () => {
    const refDate = new Date('2026-12-05T12:00:00');
    const [alert] = buildUpcomingAlerts(
      [makeReminder({ dueDate: '2026-12-06', amount: 0, isVariableAmount: true })],
      [],
      DEFAULT_NOTIFICATION_SETTINGS,
      refDate
    );

    const content = formatNotificationContent(alert);
    expect(content.title).toContain('Mañana vence');
    expect(content.title).toContain('Edenor Luz');
    expect(content.body).toContain('Monto variable (a confirmar)');
  });

  it('dispatches native notifications once per day per alert (deduplication)', async () => {
    const mockNotification = vi.fn();
    Object.defineProperty(mockNotification, 'permission', { value: 'granted', configurable: true });
    vi.stubGlobal('Notification', mockNotification);

    const refDate = new Date('2026-12-05T12:00:00');
    const alerts = buildUpcomingAlerts(
      [makeReminder({ dueDate: '2026-12-05', title: 'Agua AySA' })],
      [],
      DEFAULT_NOTIFICATION_SETTINGS,
      refDate
    );

    const firstCount = await dispatchDueNotifications(alerts, DEFAULT_NOTIFICATION_SETTINGS, refDate);
    const secondCount = await dispatchDueNotifications(alerts, DEFAULT_NOTIFICATION_SETTINGS, refDate);

    expect(firstCount).toBe(1);
    expect(secondCount).toBe(0);
    expect(mockNotification).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it('persists and loads notification settings from localStorage', () => {
    saveNotificationSettings({
      enabled: false,
      leadDays: [3, 1],
      includeCommitments: false,
    });

    const loaded = loadNotificationSettings();
    expect(loaded).toEqual({
      enabled: false,
      leadDays: [3, 1],
      includeCommitments: false,
    });
  });
});
