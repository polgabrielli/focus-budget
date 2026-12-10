import React, { useState, useEffect } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { type CurrencyCode, type RecurrenceInterval, type Reminder } from '../../types';
import {
  RECURRENCE_LABELS,
  getNextUpcomingRecurringDueDate,
} from '../../services/calendarService';
import { X, Plus, Check, CheckCheck, Clock, Calendar, Repeat, Sparkles } from 'lucide-react';

interface NewReminderModalProps {
  reminderToEdit?: Reminder | null;
  onClose: () => void;
}

const RECURRENCE_OPTIONS: RecurrenceInterval[] = [
  'monthly',
  'bimonthly',
  'biweekly',
  'weekly',
  'yearly',
];

export const NewReminderModal: React.FC<NewReminderModalProps> = ({
  reminderToEdit = null,
  onClose,
}) => {
  const {
    addReminder,
    updateReminder,
    markReminderAlreadyPaid,
    categories,
    activeCurrency,
    selectedDate,
    exchangeRate,
  } = useBudget();
  const isEditing = Boolean(reminderToEdit);

  const expenseCategories = categories.filter((c) => c.type === 'expense');

  const [title, setTitle] = useState(reminderToEdit?.title || '');
  const [isVariableAmount, setIsVariableAmount] = useState(
    Boolean(reminderToEdit?.isVariableAmount)
  );
  const [amountStr, setAmountStr] = useState(
    reminderToEdit && reminderToEdit.amount > 0 ? String(reminderToEdit.amount) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    reminderToEdit?.currency || activeCurrency
  );
  const [categoryId, setCategoryId] = useState(reminderToEdit?.categoryId || 'cat-hogar');
  const [dueDate, setDueDate] = useState(reminderToEdit?.dueDate || selectedDate);
  const [isRecurring, setIsRecurring] = useState(
    reminderToEdit ? reminderToEdit.isRecurring : true
  );
  const [recurrenceInterval, setRecurrenceInterval] = useState<RecurrenceInterval>(
    reminderToEdit?.recurrenceInterval || 'monthly'
  );
  const [notes, setNotes] = useState(reminderToEdit?.notes || '');
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [recordExpense, setRecordExpense] = useState(false);

  const todayStr = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })();

  const isPastDueDate = Boolean(dueDate && dueDate < todayStr);
  const canMarkAlreadyPaid = !isEditing || reminderToEdit?.status === 'pending';
  const nextUpcomingDueDate =
    isRecurring && dueDate
      ? getNextUpcomingRecurringDueDate(
          dueDate,
          recurrenceInterval,
          parseInt(dueDate.split('-')[2], 10),
          todayStr
        )
      : null;

  const mepRate = exchangeRate?.mep?.venta || exchangeRate?.venta || 1400;
  const oficialRate = exchangeRate?.oficial?.venta || 1400;

  const parsedAmount = parseFloat(amountStr.replace(',', '.')) || 0;
  const symbol = currency === 'ARS' ? '$' : 'US$';
  const isAmountValid = isVariableAmount ? parsedAmount >= 0 : parsedAmount > 0;
  const isValid = Boolean(title.trim()) && isAmountValid && Boolean(dueDate);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    if (reminderToEdit) {
      await updateReminder(reminderToEdit.id, {
        title: title.trim(),
        amount: Math.max(0, parsedAmount),
        isVariableAmount,
        currency,
        dueDate,
        categoryId,
        isRecurring,
        recurrenceInterval: isRecurring ? recurrenceInterval : undefined,
        notes: notes.trim(),
      });
      if (alreadyPaid && reminderToEdit.status === 'pending') {
        await markReminderAlreadyPaid(reminderToEdit.id);
      }
    } else {
      await addReminder({
        title: title.trim(),
        amount: Math.max(0, parsedAmount),
        isVariableAmount,
        currency,
        dueDate,
        categoryId,
        isRecurring,
        recurrenceInterval: isRecurring ? recurrenceInterval : undefined,
        notes: notes.trim() || undefined,
        alreadyPaid,
        recordExpense: alreadyPaid && recordExpense,
      });
    }

    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar Vencimiento' : 'Nuevo Vencimiento'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border border-surfaceBorder rounded-t-3xl sm:rounded-3xl w-full max-w-md p-5 shadow-2xl flex flex-col gap-4 max-h-[92vh] overflow-y-auto animate-sheetUp"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-surfaceBorder/70 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
            <h2 className="text-sm font-bold text-white">
              {isEditing ? 'Editar Vencimiento' : 'Nuevo Vencimiento'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl active-press"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {/* Título del servicio */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300">
              Nombre del Servicio o Pago
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Internet Fibertel, Edenor, Expensas, Tarjeta..."
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              required
              autoFocus
            />
          </div>

          {/* Toggle: Variable Amount */}
          <label className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3.5 flex items-center justify-between cursor-pointer gap-2">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="text-xs font-semibold text-slate-100 block">
                  El monto varía cada vez
                </span>
                <span className="text-[11px] text-slate-400">
                  Ideal para luz, gas, expensas o tarjeta: podés dejarlo vacío y confirmarlo al pagar
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isVariableAmount}
              onChange={(e) => setIsVariableAmount(e.target.checked)}
              className="w-4 h-4 accent-amber-500 rounded shrink-0"
            />
          </label>

          {/* Monto y Moneda */}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-300">
                {isVariableAmount ? 'Monto aproximado (opcional)' : 'Monto Estimado'}
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">
                  {symbol}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={isVariableAmount ? '0' : '1'}
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder={isVariableAmount ? 'A confirmar al pagar' : '0'}
                  className="w-full bg-background border border-surfaceBorder rounded-xl pl-9 pr-3 py-2.5 min-h-[42px] text-sm font-mono tabular-nums font-bold text-white placeholder:text-xs placeholder:font-sans placeholder:font-normal placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  required={!isVariableAmount}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Moneda
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full bg-background border border-surfaceBorder rounded-xl px-2.5 py-2.5 min-h-[42px] text-xs font-semibold text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="ARS">ARS ($)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
          </div>

          {currency === 'USD' && (
            <div className="px-3 py-2 bg-surfaceElevated rounded-xl border border-surfaceBorder flex items-center justify-between text-xs text-slate-400 tabular-nums animate-fadeIn">
              <span>Cotización dólar:</span>
              <span className="font-semibold text-slate-200">
                MEP ${mepRate.toLocaleString('es-AR')} · Oficial ${oficialRate.toLocaleString('es-AR')}
              </span>
            </div>
          )}

          {/* Categoría asociada */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300">
              Categoría
            </label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3 py-2.5 min-h-[42px] text-xs font-medium text-white focus:outline-none focus:border-indigo-500"
            >
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Fecha de vencimiento */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>Fecha de Vencimiento</span>
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white tabular-nums focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          {/* Recurrente Toggle + Frequency */}
          <div className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3.5 flex flex-col gap-2.5">
            <label className="flex items-center justify-between cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Repeat className="w-4 h-4 text-indigo-400 shrink-0" />
                <div>
                  <span className="text-xs font-semibold text-slate-100 block">
                    ¿Es un pago recurrente?
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Al pagarlo se renueva automáticamente para la próxima fecha
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={isRecurring}
                onChange={(e) => setIsRecurring(e.target.checked)}
                className="w-4 h-4 accent-indigo-500 rounded shrink-0"
              />
            </label>

            {isRecurring && (
              <div className="pt-2.5 border-t border-surfaceBorder/70 flex flex-wrap gap-1.5 animate-fadeIn">
                {RECURRENCE_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setRecurrenceInterval(opt)}
                    className={`px-2.5 py-1.5 min-h-[30px] rounded-lg text-xs font-semibold border transition-colors active-press ${
                      recurrenceInterval === opt
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : 'bg-background text-slate-300 border-surfaceBorder hover:text-white'
                    }`}
                  >
                    {RECURRENCE_LABELS[opt]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Already Paid Toggle (for past-due bills or already settled cycles) */}
          {canMarkAlreadyPaid && (
            <div
              className={`border rounded-2xl p-3.5 flex flex-col gap-2.5 transition-colors ${
                alreadyPaid
                  ? 'bg-emerald-500/10 border-emerald-500/40'
                  : isPastDueDate
                  ? 'bg-amber-500/10 border-amber-500/35'
                  : 'bg-surfaceElevated border-surfaceBorder'
              }`}
            >
              <label className="flex items-center justify-between cursor-pointer gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCheck
                    className={`w-4 h-4 shrink-0 ${
                      alreadyPaid ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-slate-100">
                        Ya pagué este período
                      </span>
                      {isPastDueDate && !alreadyPaid && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          Fecha pasada
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      {isRecurring && nextUpcomingDueDate
                        ? `No aparecerá vencido: se agendará directo para ${nextUpcomingDueDate}.`
                        : 'Se guardará como saldado en el historial sin aparecer pendiente.'}
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={alreadyPaid}
                  onChange={(e) => {
                    setAlreadyPaid(e.target.checked);
                    if (!e.target.checked) setRecordExpense(false);
                  }}
                  className="w-4 h-4 accent-emerald-500 rounded shrink-0"
                />
              </label>

              {!isEditing && alreadyPaid && parsedAmount > 0 && (
                <label className="pt-2.5 border-t border-emerald-500/20 flex items-center justify-between cursor-pointer gap-2 animate-fadeIn">
                  <span className="text-[11px] text-emerald-200/90">
                    Registrar también el gasto en movimientos ({dueDate})
                  </span>
                  <input
                    type="checkbox"
                    checked={recordExpense}
                    onChange={(e) => setRecordExpense(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded shrink-0"
                  />
                </label>
              )}
            </div>
          )}

          {/* Optional notes (client number, payment instructions) */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300">
              Nota o N° de cliente (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Cliente 459201, pagar por PagoMisCuentas..."
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Submit */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={!isValid}
              className={`w-full py-3.5 min-h-[48px] font-bold text-xs rounded-2xl flex items-center justify-center gap-2 transition-colors active-press ${
                isValid
                  ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-950/50'
                  : 'bg-surfaceHighlight text-slate-500 cursor-not-allowed'
              }`}
            >
              {isEditing ? (
                <Check className="w-4 h-4 stroke-[2.5]" />
              ) : (
                <Plus className="w-4 h-4 stroke-[2.5]" />
              )}
              <span>
                {isEditing
                  ? alreadyPaid
                    ? 'Guardar y marcar pagado'
                    : 'Guardar Cambios'
                  : alreadyPaid
                  ? isRecurring && nextUpcomingDueDate
                    ? `Guardar (próximo: ${nextUpcomingDueDate})`
                    : 'Guardar como Pagado'
                  : 'Guardar en Radar'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
