import React, { useState, useEffect, useMemo } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { type Commitment, type CommitmentType, type CurrencyCode } from '../../types';
import { X, Plus, Check, Layers, User, Bell } from 'lucide-react';

interface NewCommitmentModalProps {
  initialType?: CommitmentType;
  commitmentToEdit?: Commitment | null;
  onClose: () => void;
}

export const NewCommitmentModal: React.FC<NewCommitmentModalProps> = ({
  initialType = 'debt',
  commitmentToEdit = null,
  onClose,
}) => {
  const { addCommitment, updateCommitment, commitments, activeCurrency, exchangeRate } = useBudget();
  const isEditing = Boolean(commitmentToEdit);

  const [type, setType] = useState<CommitmentType>(commitmentToEdit?.type || initialType);
  const [title, setTitle] = useState(commitmentToEdit?.title || '');
  const [counterpart, setCounterpart] = useState(commitmentToEdit?.counterpart || '');
  const [totalAmountStr, setTotalAmountStr] = useState(
    commitmentToEdit ? String(commitmentToEdit.totalAmount) : ''
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    commitmentToEdit?.currency || activeCurrency
  );
  const [hasInstallments, setHasInstallments] = useState(
    Boolean(commitmentToEdit?.installmentsTotal)
  );
  const [installmentsCountStr, setInstallmentsCountStr] = useState(
    commitmentToEdit?.installmentsTotal ? String(commitmentToEdit.installmentsTotal) : '3'
  );
  const [dueDate, setDueDate] = useState(commitmentToEdit?.dueDate || '');
  const [notes, setNotes] = useState(commitmentToEdit?.notes || '');

  // Suggest existing people to avoid re-typing names
  const existingPeople = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of commitments) {
      const name = c.counterpart.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    }
    return Array.from(seen.values()).slice(0, 8);
  }, [commitments]);

  const mepRate = exchangeRate?.mep?.venta || exchangeRate?.venta || 1400;
  const oficialRate = exchangeRate?.oficial?.venta || 1400;

  const parsedAmount = parseFloat(totalAmountStr.replace(',', '.')) || 0;
  const parsedInstallments = hasInstallments
    ? parseInt(installmentsCountStr, 10) || 1
    : undefined;

  const installmentPreview =
    parsedInstallments && parsedInstallments > 0
      ? Math.round(parsedAmount / parsedInstallments)
      : 0;

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !counterpart.trim() || parsedAmount <= 0) return;

    if (commitmentToEdit) {
      await updateCommitment(commitmentToEdit.id, {
        title: title.trim(),
        counterpart: counterpart.trim(),
        type,
        totalAmount: parsedAmount,
        currency,
        installmentsTotal: parsedInstallments,
        dueDate: dueDate || null,
        notes: notes.trim(),
      });
    } else {
      await addCommitment({
        title: title.trim(),
        counterpart: counterpart.trim(),
        type,
        totalAmount: parsedAmount,
        currency,
        installmentsTotal: parsedInstallments,
        dueDate: dueDate || null,
        notes: notes.trim() || undefined,
      });
    }

    onClose();
  };

  const symbol = currency === 'ARS' ? '$' : 'US$';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar Compromiso' : 'Nuevo Compromiso'}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border border-surfaceBorder rounded-t-3xl sm:rounded-3xl w-full max-w-md p-5 shadow-2xl flex flex-col gap-4 max-h-[92vh] overflow-y-auto animate-sheetUp"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-surfaceBorder/70 pb-3">
          <h2 className="text-sm font-bold text-white">
            {isEditing ? 'Editar Compromiso' : 'Nuevo Compromiso'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl active-press"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Type Toggle: Debo vs Me deben */}
        <div className="grid grid-cols-2 p-1 bg-surfaceElevated border border-surfaceBorder rounded-2xl gap-1">
          <button
            type="button"
            onClick={() => setType('debt')}
            className={`py-2.5 min-h-[40px] text-xs font-bold rounded-xl transition-colors active-press ${
              type === 'debt'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Debo
          </button>
          <button
            type="button"
            onClick={() => setType('credit')}
            className={`py-2.5 min-h-[40px] text-xs font-bold rounded-xl transition-colors active-press ${
              type === 'credit'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Me deben
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {/* Contraparte (Persona o entidad) */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-400" />
              <span>{type === 'debt' ? '¿A quién le debés?' : '¿Quién te debe?'}</span>
            </label>
            <input
              type="text"
              value={counterpart}
              onChange={(e) => setCounterpart(e.target.value)}
              placeholder="Ej: Mamá, Lucas, Banco Galicia..."
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              required
              autoFocus
            />
            {existingPeople.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {existingPeople.map((person) => (
                  <button
                    key={person}
                    type="button"
                    onClick={() => setCounterpart(person)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors active-press ${
                      counterpart.toLowerCase() === person.toLowerCase()
                        ? 'bg-indigo-600/30 text-indigo-200 border-indigo-500/50'
                        : 'bg-surfaceElevated text-slate-300 border-surfaceBorder hover:text-white'
                    }`}
                  >
                    {person}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Título o Concepto */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300">
              Concepto o Motivo
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Préstamo arreglos casa, Cena compartida, Tarjeta..."
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          {/* Monto y Moneda */}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 flex flex-col gap-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Monto Total
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">
                  {symbol}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="1"
                  value={totalAmountStr}
                  onChange={(e) => setTotalAmountStr(e.target.value)}
                  placeholder="0"
                  className="w-full bg-background border border-surfaceBorder rounded-xl pl-9 pr-3 py-2.5 min-h-[42px] text-sm font-mono tabular-nums font-bold text-white focus:outline-none focus:border-indigo-500"
                  required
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

          {/* Cuotas fijas toggle */}
          <div className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3.5 flex flex-col gap-2.5">
            <label className="flex items-center justify-between cursor-pointer">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-400" />
                <div>
                  <span className="text-xs font-medium text-slate-200 block">
                    ¿Se cancela en cuotas fijas?
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Si no, podés ir anotando pagos libres del monto que puedas
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={hasInstallments}
                onChange={(e) => setHasInstallments(e.target.checked)}
                className="w-4 h-4 accent-indigo-500 rounded shrink-0"
              />
            </label>

            {hasInstallments && (
              <div className="pt-2.5 border-t border-surfaceBorder/70 flex items-center justify-between gap-3 animate-fadeIn">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Total cuotas:</span>
                  <input
                    type="number"
                    min="2"
                    max="60"
                    value={installmentsCountStr}
                    onChange={(e) => setInstallmentsCountStr(e.target.value)}
                    className="w-16 bg-background border border-surfaceBorder rounded-lg px-2 py-1.5 text-xs text-center font-bold text-white tabular-nums"
                  />
                </div>
                {installmentPreview > 0 && (
                  <span className="text-xs text-indigo-300 font-mono tabular-nums">
                    ~ {symbol} {installmentPreview.toLocaleString('es-AR')} / cuota
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Fecha de vencimiento opcional */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
              <span>Fecha límite o de aviso (opcional)</span>
              {type === 'debt' && (
                <span className="text-[11px] text-indigo-300 flex items-center gap-1 font-normal">
                  <Bell className="w-3 h-3" />
                  Avisa en Radar
                </span>
              )}
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white tabular-nums focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Notas opcionales */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-300">
              Notas, Alias o CBU (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej: Alias lucas.mp, CBU, acuerdo de pago..."
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2.5 min-h-[42px] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Botón Guardar */}
          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3.5 min-h-[48px] bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-2xl flex items-center justify-center gap-2 shadow-lg shadow-indigo-950/50 active-press transition-colors"
            >
              {isEditing ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{isEditing ? 'Guardar Cambios' : 'Guardar Compromiso'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
