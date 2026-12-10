import React, { useState, useEffect, useCallback } from 'react';
import { useBudget } from '../../context/BudgetContext';
import {
  calculateDueUrgency,
  generateGoogleCalendarUrl,
  downloadIcsFile,
  downloadAllRemindersIcs,
  RECURRENCE_LABELS,
} from '../../services/calendarService';
import {
  getNotificationPermission,
  requestNotificationPermission,
  sendTestNotification,
  type NotificationPermissionState,
} from '../../services/notificationService';
import { convertAmount } from '../../services/currencyService';
import { CategoryIcon } from '../Common/CategoryIcon';
import { NewReminderModal } from './NewReminderModal';
import { CalendarSyncPanel } from './CalendarSyncPanel';
import { type Reminder, type Transaction } from '../../types';
import {
  Clock,
  Plus,
  Check,
  CheckCheck,
  Calendar,
  Download,
  Trash2,
  Repeat,
  ExternalLink,
  Pencil,
  Bell,
  BellRing,
  BellOff,
  SlidersHorizontal,
  Sparkles,
  History,
  ChevronDown,
  ChevronUp,
  StickyNote,
  CalendarCheck,
} from 'lucide-react';
import confetti from 'canvas-confetti';

const LEAD_DAY_OPTIONS = [
  { days: 7, label: '7 días antes' },
  { days: 3, label: '3 días antes' },
  { days: 1, label: '1 día antes' },
  { days: 0, label: 'El mismo día' },
];

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export const RemindersView: React.FC = () => {
  const {
    activeReminders,
    reminders,
    commitments,
    categories,
    payReminder,
    markReminderAlreadyPaid,
    deleteReminder,
    getReminderPayments,
    activeCurrency,
    exchangeRate,
    openKeypad,
    notificationSettings,
    updateNotificationSettings,
  } = useBudget();

  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Notification controls state
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermission()
  );
  const [isNotifConfigOpen, setIsNotifConfigOpen] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);

  // Expandable payment history per recurring reminder
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [reminderHistoryMap, setReminderHistoryMap] = useState<Record<string, Transaction[]>>({});

  const symbol = activeCurrency === 'ARS' ? '$' : 'US$';
  const rate = exchangeRate?.venta || 1400;

  // Convert each reminder amount to activeCurrency before summing
  const totalPendingAmount = activeReminders.reduce(
    (sum, r) => sum + convertAmount(r.amount, r.currency, activeCurrency, rate),
    0
  );
  const unconfirmedCount = activeReminders.filter(
    (r) => r.isVariableAmount || r.amount <= 0
  ).length;

  const completedReminders = reminders.filter((r) => r.status === 'paid' && !r.deletedAt);
  const activeDebtsWithDate = commitments.filter(
    (c) => c.type === 'debt' && !c.isCompleted && !c.deletedAt && Boolean(c.dueDate)
  );

  const loadReminderHistory = useCallback(
    async (reminderId: string) => {
      const list = await getReminderPayments(reminderId);
      setReminderHistoryMap((prev) => ({ ...prev, [reminderId]: list }));
    },
    [getReminderPayments]
  );

  useEffect(() => {
    if (expandedHistoryId) {
      void loadReminderHistory(expandedHistoryId);
    }
  }, [expandedHistoryId, reminders, loadReminderHistory]);

  const handleEnableNotifications = async () => {
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === 'granted') {
      updateNotificationSettings({ enabled: true });
      setNotifFeedback('¡Listo! Avisos activados en este dispositivo.');
    } else if (result === 'denied') {
      setNotifFeedback('Las notificaciones están bloqueadas en la configuración del navegador.');
    } else {
      setNotifFeedback('Podés activarlas cuando quieras o exportar tus vencimientos al calendario.');
    }
  };

  const handleTestNotification = async () => {
    const sent = await sendTestNotification();
    setNotifFeedback(
      sent
        ? 'Te enviamos una notificación de prueba.'
        : 'Primero activá el permiso de notificaciones en tu navegador.'
    );
  };

  const toggleLeadDay = (days: number) => {
    const exists = notificationSettings.leadDays.includes(days);
    const next = exists
      ? notificationSettings.leadDays.filter((d) => d !== days)
      : [...notificationSettings.leadDays, days].sort((a, b) => b - a);
    updateNotificationSettings({ leadDays: next.length > 0 ? next : [0] });
  };

  const handlePay = async (reminder: Reminder) => {
    // If amount is variable or not yet confirmed, open the keypad so the user enters the actual bill amount
    if (reminder.isVariableAmount || reminder.amount <= 0) {
      openKeypad({ reminderToPay: reminder });
      return;
    }

    await payReminder(reminder.id);

    try {
      if ('vibrate' in navigator) {
        navigator.vibrate(15);
      }
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!prefersReducedMotion) {
        confetti({
          particleCount: 20,
          spread: 55,
          origin: { y: 0.4 },
          colors: ['#10B981', '#6366F1', '#3B82F6'],
        });
      }
    } catch {
      // Ignore
    }
  };

  return (
    <div className="w-full max-w-md mx-auto px-4 flex flex-col gap-4 pb-24 animate-fadeIn">
      {/* Summary Header Card */}
      <div className="bg-surface border border-surfaceBorder rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                Radar de Vencimientos
              </h2>
              <p className="text-xs text-slate-400">Servicios, pagos recurrentes y avisos</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsNewModalOpen(true)}
            className="flex items-center gap-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white px-3.5 py-2 min-h-[38px] rounded-xl active-press"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Nuevo</span>
          </button>
        </div>

        {/* Total to pay converted to activeCurrency */}
        <div className="flex items-baseline justify-between pt-3 border-t border-surfaceBorder/80">
          <div className="flex flex-col">
            <span className="text-xs font-medium text-slate-400">Total próximo por vencer</span>
            {unconfirmedCount > 0 && (
              <span className="text-[11px] text-amber-300/90">
                Incluye {unconfirmedCount}{' '}
                {unconfirmedCount === 1 ? 'pago de monto variable' : 'pagos de monto variable'}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            <span className="text-xs font-semibold text-slate-400">{symbol}</span>
            <span className="text-xl font-extrabold text-slate-100">
              {Math.round(totalPendingAmount).toLocaleString('es-AR')}
            </span>
          </div>
        </div>
      </div>

      {/* Google Calendar Direct Bidirectional Sync (Desktop) / Status (Mobile) */}
      <CalendarSyncPanel />

      {/* Proactive Notifications & Calendar Sync Card (Anti-Olvido) */}
      <div className="bg-surface border border-surfaceBorder rounded-2xl p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                permission === 'granted' && notificationSettings.enabled
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : permission === 'denied'
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-indigo-500/15 text-indigo-400'
              }`}
            >
              {permission === 'granted' && notificationSettings.enabled ? (
                <BellRing className="w-4 h-4" />
              ) : permission === 'denied' ? (
                <BellOff className="w-4 h-4" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <span className="text-xs font-bold text-slate-100 block">
                Notificaciones anti-olvido
              </span>
              <span className="text-[11px] text-slate-400 block truncate">
                {permission === 'granted' && notificationSettings.enabled
                  ? `Activas (${notificationSettings.leadDays
                      .map((d) => (d === 0 ? 'hoy' : `${d}d`))
                      .join(', ')})`
                  : permission === 'denied'
                  ? 'Bloqueadas en el navegador · Usá el calendario'
                  : permission === 'unsupported'
                  ? 'Usá el aviso en pantalla o exportá al calendario'
                  : 'Recibí alertas antes de que venza cada pago'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {permission === 'default' && (
              <button
                type="button"
                onClick={handleEnableNotifications}
                className="px-3 py-1.5 min-h-[34px] rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold active-press"
              >
                Activar
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsNotifConfigOpen((prev) => !prev)}
              aria-label="Configurar notificaciones"
              className="p-2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-xl bg-surfaceHighlight text-slate-300 hover:text-white border border-surfaceBorder active-press"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {notifFeedback && (
          <p className="text-[11px] text-indigo-200 bg-indigo-500/15 border border-indigo-500/30 rounded-xl px-3 py-2 animate-fadeIn">
            {notifFeedback}
          </p>
        )}

        {isNotifConfigOpen && (
          <div className="pt-2.5 border-t border-surfaceBorder/70 flex flex-col gap-3 animate-fadeIn">
            {/* Lead days selector */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-slate-300">
                ¿Cuándo querés que te avisemos?
              </span>
              <div className="flex flex-wrap gap-1.5">
                {LEAD_DAY_OPTIONS.map((opt) => {
                  const active = notificationSettings.leadDays.includes(opt.days);
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      onClick={() => toggleLeadDay(opt.days)}
                      className={`px-2.5 py-1.5 min-h-[30px] rounded-lg text-[11px] font-semibold border transition-colors active-press ${
                        active
                          ? 'bg-indigo-600/30 text-indigo-200 border-indigo-500/50'
                          : 'bg-background text-slate-400 border-surfaceBorder hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Include debt due dates toggle */}
            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>Avisar también fechas límite de deudas</span>
              <input
                type="checkbox"
                checked={notificationSettings.includeCommitments}
                onChange={(e) =>
                  updateNotificationSettings({ includeCommitments: e.target.checked })
                }
                className="w-4 h-4 accent-indigo-500 rounded"
              />
            </label>

            {/* Enable / Pause & Test row */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {permission === 'granted' && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      updateNotificationSettings({ enabled: !notificationSettings.enabled })
                    }
                    className="px-3 py-1.5 min-h-[34px] rounded-xl bg-surfaceHighlight border border-surfaceBorder text-xs font-semibold text-slate-200 hover:text-white active-press"
                  >
                    {notificationSettings.enabled ? 'Pausar avisos' : 'Reanudar avisos'}
                  </button>
                  <button
                    type="button"
                    onClick={handleTestNotification}
                    className="px-3 py-1.5 min-h-[34px] rounded-xl bg-indigo-600/25 border border-indigo-500/40 text-xs font-semibold text-indigo-200 hover:text-white active-press"
                  >
                    Probar notificación
                  </button>
                </>
              )}

              {(activeReminders.length > 0 || activeDebtsWithDate.length > 0) && (
                <button
                  type="button"
                  onClick={() =>
                    downloadAllRemindersIcs(
                      activeReminders,
                      notificationSettings.includeCommitments ? activeDebtsWithDate : []
                    )
                  }
                  className="flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl bg-amber-500/15 border border-amber-500/30 text-xs font-semibold text-amber-200 hover:text-white active-press"
                >
                  <CalendarCheck className="w-3.5 h-3.5" />
                  <span>Exportar todos al Calendario (.ics)</span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Tip: las notificaciones del navegador suenan al abrir la app o mientras está abierta.
              Para recibir alarmas nativas en iPhone o celular incluso sin abrir la app durante días,
              tocá <strong className="text-slate-200">Exportar todos al Calendario (.ics)</strong>{' '}
              (incluye repetición y 4 alarmas: 7d, 3d, 1d y hoy).
            </p>
          </div>
        )}
      </div>

      {/* Section Title */}
      <div className="flex items-center justify-between px-0.5">
        <h3 className="text-xs font-semibold text-slate-300">
          Próximos Vencimientos ({activeReminders.length})
        </h3>
        {activeReminders.length > 0 && (
          <button
            type="button"
            onClick={() =>
              downloadAllRemindersIcs(
                activeReminders,
                notificationSettings.includeCommitments ? activeDebtsWithDate : []
              )
            }
            className="flex items-center gap-1 text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 active-press"
            title="Descargar todos los vencimientos en un solo archivo .ics con 4 alarmas"
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            <span>Todos a Calendario</span>
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {activeReminders.length === 0 ? (
          <div className="bg-surface border border-surfaceBorder rounded-2xl p-7 text-center flex flex-col items-center justify-center gap-2">
            <p className="text-sm font-semibold text-white">
              ¡Estás al día con todos tus pagos!
            </p>
            <p className="text-xs text-slate-400 max-w-xs">
              Cargá tus servicios, suscripciones o pagos con monto variable para que te avisemos antes
              de cada vencimiento.
            </p>
            <button
              type="button"
              onClick={() => setIsNewModalOpen(true)}
              className="mt-2 flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl active-press"
            >
              <Plus className="w-4 h-4" />
              <span>Añadir vencimiento</span>
            </button>
          </div>
        ) : (
          activeReminders.map((reminder) => {
            const cat = categories.find((c) => c.id === reminder.categoryId);
            const urgency = calculateDueUrgency(reminder.dueDate);
            const reminderSymbol = reminder.currency === 'ARS' ? '$' : 'US$';
            const gCalUrl = generateGoogleCalendarUrl(reminder);
            const isVariable = Boolean(reminder.isVariableAmount || reminder.amount <= 0);
            const recurrenceLabel =
              RECURRENCE_LABELS[reminder.recurrenceInterval || 'monthly'];
            const isHistoryExpanded = expandedHistoryId === reminder.id;
            const pastPayments = reminderHistoryMap[reminder.id] || [];

            return (
              <div
                key={reminder.id}
                className="bg-surface border border-surfaceBorder rounded-2xl p-4 flex flex-col gap-3 hover:border-slate-600 transition-colors"
              >
                {/* Top Row: Service info and Urgency Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: `${cat?.color || '#3B82F6'}20`,
                        color: cat?.color || '#3B82F6',
                      }}
                    >
                      <CategoryIcon name={cat?.icon || 'Clock'} className="w-5 h-5" />
                    </div>

                    <div className="flex flex-col min-w-0 gap-0.5">
                      <span className="text-sm font-bold text-white truncate">
                        {reminder.title}
                      </span>
                      <div className="flex items-center flex-wrap gap-1.5 text-xs text-slate-400">
                        <span>{cat?.name || 'Servicio'}</span>
                        {reminder.isRecurring && (
                          <span className="flex items-center gap-1 text-indigo-300 text-[11px] bg-indigo-500/15 px-2 py-0.5 rounded-md border border-indigo-500/30">
                            <Repeat className="w-3 h-3" />
                            <span>{recurrenceLabel}</span>
                          </span>
                        )}
                        {isVariable && (
                          <span className="flex items-center gap-1 text-amber-300 text-[11px] bg-amber-500/15 px-2 py-0.5 rounded-md border border-amber-500/30">
                            <Sparkles className="w-3 h-3" />
                            <span>Variable</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Urgency Badge */}
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full border shrink-0 tabular-nums ${urgency.badgeClass}`}
                  >
                    {urgency.label}
                  </span>
                </div>

                {/* Notes preview if set */}
                {reminder.notes && (
                  <div className="flex items-start gap-1.5 text-[11px] text-slate-400 bg-background/60 border border-surfaceBorder/70 rounded-xl px-2.5 py-1.5">
                    <StickyNote className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                    <span className="break-words">{reminder.notes}</span>
                  </div>
                )}

                {/* Middle Row: Due Date and Amount */}
                <div className="flex items-baseline justify-between pt-1">
                  <div>
                    <span className="text-xs text-slate-400 block">
                      Fecha límite
                    </span>
                    <div className="flex items-center gap-1.5 text-xs text-slate-200 font-medium tabular-nums mt-0.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span>{reminder.dueDate}</span>
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="text-xs text-slate-400 block">
                      {isVariable
                        ? reminder.amount > 0
                          ? 'Último / estimado'
                          : 'Monto variable'
                        : 'Monto estimado'}
                    </span>
                    <div className="flex items-baseline justify-end gap-1 font-mono tabular-nums mt-0.5">
                      {isVariable && reminder.amount <= 0 ? (
                        <span className="text-sm font-bold font-sans text-amber-300">
                          A confirmar
                        </span>
                      ) : (
                        <>
                          <span className="text-xs font-semibold text-slate-400">
                            {isVariable ? `~ ${reminderSymbol}` : reminderSymbol}
                          </span>
                          <span className="text-lg font-extrabold text-white">
                            {reminder.amount.toLocaleString('es-AR')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Bottom Row: Calendar Sync, Edit Reminder, Delete, Edit Amount & Settle */}
                <div className="flex items-center justify-between pt-2.5 border-t border-surfaceBorder/70 gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <a
                      href={gCalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-slate-200 hover:text-white bg-surfaceHighlight/70 hover:bg-surfaceHighlight rounded-xl border border-surfaceBorder transition-colors active-press"
                      title="Sincronizar evento con Google Calendar"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Google Cal</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => downloadIcsFile(reminder)}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-slate-200 hover:text-white bg-surfaceHighlight/70 hover:bg-surfaceHighlight rounded-xl border border-surfaceBorder transition-colors active-press"
                      title="Descargar archivo .ics con alarmas escalonadas (7d, 3d, 1d, hoy)"
                    >
                      <Download className="w-3.5 h-3.5 text-indigo-400" />
                      <span>.ics</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingReminder(reminder)}
                      className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl active-press transition-colors"
                      title="Editar vencimiento"
                      aria-label={`Editar vencimiento ${reminder.title}`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </button>

                    {deleteConfirmId === reminder.id ? (
                      <div className="flex items-center gap-1 bg-rose-950/90 p-1 rounded-xl border border-rose-500/40 animate-fadeIn">
                        <button
                          type="button"
                          onClick={() => deleteReminder(reminder.id)}
                          className="px-2.5 py-1 min-h-[30px] text-xs font-bold text-white bg-rose-600 rounded-lg"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          aria-label="Cancelar eliminación"
                          className="px-2 py-1 min-h-[30px] text-xs text-slate-300 hover:text-white"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(reminder.id)}
                        className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-rose-400 rounded-xl active-press transition-colors"
                        title="Eliminar vencimiento"
                        aria-label="Eliminar vencimiento"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 ml-auto flex-wrap justify-end">
                    <button
                      type="button"
                      onClick={() => void markReminderAlreadyPaid(reminder.id)}
                      className="flex items-center gap-1 px-2.5 py-2 min-h-[38px] bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-semibold rounded-xl transition-colors active-press"
                      title={
                        reminder.isRecurring
                          ? 'Marcar este período como ya pagado y pasar al próximo vencimiento (sin duplicar gasto)'
                          : 'Marcar como ya pagado sin registrar un gasto nuevo'
                      }
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Ya pagué</span>
                    </button>

                    {!isVariable && (
                      <button
                        type="button"
                        onClick={() => openKeypad({ reminderToPay: reminder })}
                        className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl bg-surfaceHighlight text-slate-300 hover:text-white border border-surfaceBorder active-press"
                        title="Ajustar monto exacto antes de pagar"
                        aria-label={`Editar monto de ${reminder.title}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handlePay(reminder)}
                      className="flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition-colors active-press"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>{isVariable ? 'Ingresar y Pagar' : '✓ Pagar'}</span>
                    </button>
                  </div>
                </div>

                {/* Recurring payment history toggle */}
                {reminder.isRecurring && reminder.paidDate && (
                  <div className="pt-2 border-t border-surfaceBorder/60 flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHistoryId(isHistoryExpanded ? null : reminder.id)
                      }
                      className="flex items-center justify-between text-[11px] font-semibold text-slate-400 hover:text-slate-200 py-0.5"
                    >
                      <span className="flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Pagos anteriores de este servicio</span>
                      </span>
                      {isHistoryExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {isHistoryExpanded && (
                      <div className="flex flex-col gap-1 animate-fadeIn">
                        {pastPayments.length === 0 ? (
                          <span className="text-[11px] text-slate-500 py-1">
                            Sin historial previo registrado.
                          </span>
                        ) : (
                          pastPayments.slice(0, 6).map((tx) => (
                            <div
                              key={tx.id}
                              className="flex items-center justify-between bg-background/70 border border-surfaceBorder/70 rounded-xl px-2.5 py-1.5 text-xs tabular-nums"
                            >
                              <span className="text-slate-400 text-[11px]">
                                {formatShortDate(tx.date)}
                              </span>
                              <span className="font-mono font-bold text-slate-200">
                                {tx.currency === 'ARS' ? '$' : 'US$'}{' '}
                                {tx.amount.toLocaleString('es-AR')}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* History of Non-recurring Paid Bills */}
      {completedReminders.length > 0 && (
        <div className="mt-2 pt-3 border-t border-surfaceBorder/60 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowHistory(!showHistory)}
            className="flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-white px-1 py-2"
          >
            <span>Historial de pagos saldados ({completedReminders.length})</span>
            <span className="text-xs underline">
              {showHistory ? 'Ocultar' : 'Ver historial'}
            </span>
          </button>

          {showHistory && (
            <div className="flex flex-col gap-2 animate-fadeIn">
              {completedReminders.map((r) => (
                <div
                  key={r.id}
                  className="bg-surface/70 border border-surfaceBorder rounded-2xl p-3 flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-slate-200 truncate">{r.title}</span>
                      <span className="text-[11px] text-slate-400 tabular-nums">{r.dueDate}</span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-bold text-slate-300 shrink-0">
                    {r.amount > 0
                      ? `${r.currency === 'ARS' ? '$' : 'US$'} ${r.amount.toLocaleString('es-AR')}`
                      : 'Pagado'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal to add new reminder */}
      {isNewModalOpen && <NewReminderModal onClose={() => setIsNewModalOpen(false)} />}

      {/* Modal to edit existing reminder */}
      {editingReminder && (
        <NewReminderModal
          reminderToEdit={editingReminder}
          onClose={() => setEditingReminder(null)}
        />
      )}
    </div>
  );
};
