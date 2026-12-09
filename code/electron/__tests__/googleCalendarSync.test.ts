// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { type Commitment, type Reminder } from '../../src/types';
import {
  applyPulledCalendarEvents,
  buildGoogleEventFromCommitment,
  buildGoogleEventFromReminder,
  sanitizeCalendarText,
} from '../calendar/googleCalendarSync';

function makeReminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: 'rem-1',
    title: 'Edesur Luz',
    amount: 48500,
    isVariableAmount: true,
    currency: 'ARS',
    dueDate: '2026-12-20',
    categoryId: 'cat-hogar',
    isRecurring: true,
    recurrenceInterval: 'monthly',
    recurrenceDay: 20,
    notes: 'Nro cliente 99887766 alias edesur.casa',
    status: 'pending',
    paidDate: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

describe('googleCalendarSync (Privacy-Strict Bidirectional Mapping)', () => {
  it('never leaks monetary amounts or private notes into Google Calendar events', () => {
    const rem = makeReminder();
    const ev = buildGoogleEventFromReminder(rem, [7, 3, 1, 0]);
    const serialized = JSON.stringify(ev);

    expect(ev.summary).toBe('💳 Vencimiento: Edesur Luz');
    expect(ev.start?.date).toBe('2026-12-20');
    expect(ev.end?.date).toBe('2026-12-21');
    expect(ev.recurrence).toEqual(['RRULE:FREQ=MONTHLY']);
    expect(ev.reminders?.overrides).toHaveLength(4);
    expect(ev.extendedProperties?.private?.focusBudgetId).toBe('rem-1');

    // Privacy invariant: neither amount nor private notes may appear anywhere
    expect(serialized).not.toContain('48500');
    expect(serialized).not.toContain('48.500');
    expect(serialized).not.toContain('99887766');
    expect(serialized).not.toContain('edesur.casa');

    // Paid reminder updates prefix and clears alarms
    const paidEv = buildGoogleEventFromReminder(makeReminder({ status: 'paid' }));
    expect(paidEv.summary).toBe('✅ Pagado: Edesur Luz');
    expect(paidEv.reminders?.overrides).toEqual([]);
  });

  it('omits amounts and notes for debt commitments as well', () => {
    const comm: Commitment = {
      id: 'comm-1',
      title: 'Préstamo auto',
      counterpart: 'Juan',
      type: 'debt',
      totalAmount: 1500000,
      paidAmount: 500000,
      currency: 'ARS',
      dueDate: '2026-12-28',
      notes: 'CBU 000000123456789',
      isCompleted: false,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-08T10:00:00.000Z',
      deletedAt: null,
    };

    const ev = buildGoogleEventFromCommitment(comm);
    const serialized = JSON.stringify(ev);
    expect(ev?.summary).toBe('🤝 Compromiso: Juan · Préstamo auto');
    expect(serialized).not.toContain('1500000');
    expect(serialized).not.toContain('000000123456789');
  });

  it('pulls rescheduled dates from Google Calendar while preserving local amount & notes and sanitizing HTML', () => {
    const local = makeReminder({
      calendarEventId: 'g-ev-1',
      calendarEtag: '"etag-old"',
      updatedAt: '2026-12-08T10:00:00.000Z',
    });

    const { changedReminders, pulledCount } = applyPulledCalendarEvents(
      [local],
      [
        {
          id: 'g-ev-1',
          etag: '"etag-new"',
          status: 'confirmed',
          summary: '💳 Vencimiento: <b>Edesur</b> Luz Casa',
          start: { date: '2026-12-24' },
          updated: '2026-12-09T08:00:00.000Z',
          extendedProperties: { private: { focusBudgetId: 'rem-1', kind: 'reminder' } },
        },
        {
          id: 'g-ev-new',
          etag: '"etag-2"',
          status: 'confirmed',
          summary: 'Patente Auto',
          start: { date: '2026-12-30' },
          updated: '2026-12-09T09:00:00.000Z',
        },
      ]
    );

    expect(pulledCount).toBe(2);
    const updated = changedReminders.find((r) => r.id === 'rem-1');
    expect(updated?.dueDate).toBe('2026-12-24');
    expect(updated?.title).toBe('Edesur Luz Casa');
    // Amount & private notes MUST remain intact
    expect(updated?.amount).toBe(48500);
    expect(updated?.notes).toBe('Nro cliente 99887766 alias edesur.casa');

    const imported = changedReminders.find((r) => r.calendarEventId === 'g-ev-new');
    expect(imported?.title).toBe('Patente Auto');
    expect(imported?.amount).toBe(0);
    expect(imported?.isVariableAmount).toBe(true);
    expect(sanitizeCalendarText('<script>alert(1)</script>  Hola')).toBe('alert(1) Hola');
  });
});
