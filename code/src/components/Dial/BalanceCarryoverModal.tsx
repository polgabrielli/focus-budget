import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Scale, RotateCcw, Sparkles, Check } from 'lucide-react';
import { useBudget } from '../../context/BudgetContext';
import {
  calculateCalibratedOpeningBalance,
  formatMonthLabel,
} from '../../services/carryoverService';

interface BalanceCarryoverModalProps {
  onClose: () => void;
}

type ModalTab = 'calibrate' | 'opening';

export const BalanceCarryoverModal: React.FC<BalanceCarryoverModalProps> = ({ onClose }) => {
  const {
    selectedDate,
    activeCurrency,
    currentTotals,
    currentCarryover,
    setMonthOpeningBalance,
    clearMonthOpeningBalance,
  } = useBudget();

  const currentMonth = selectedDate.substring(0, 7);
  const monthLabel = formatMonthLabel(currentMonth);
  const currencySymbol = activeCurrency === 'ARS' ? '$' : 'US$';

  const initialTab: ModalTab =
    currentCarryover.directAnchor?.mode === 'manual' ? 'opening' : 'calibrate';
  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);

  // Calibrate mode state: desired current balance today
  const [calibrateSign, setCalibrateSign] = useState<'positive' | 'negative'>(
    currentTotals.availableBalance < 0 ? 'negative' : 'positive'
  );
  const [calibrateInput, setCalibrateInput] = useState<string>(
    currentTotals.availableBalance !== 0
      ? String(Math.round(Math.abs(currentTotals.availableBalance) * 100) / 100)
      : ''
  );

  // Opening balance mode state: balance on day 1 of the month
  const [openingSign, setOpeningSign] = useState<'positive' | 'negative'>(
    currentCarryover.amount < 0 ? 'negative' : 'positive'
  );
  const [openingInput, setOpeningInput] = useState<string>(
    currentCarryover.amount !== 0
      ? String(Math.round(Math.abs(currentCarryover.amount) * 100) / 100)
      : ''
  );

  const [note, setNote] = useState<string>(currentCarryover.directAnchor?.note || '');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const parseSignedAmount = (raw: string, sign: 'positive' | 'negative'): number | null => {
    const cleaned = raw.trim().replace(/\s+/g, '');
    if (!cleaned) return null;
    // Support Argentine decimal comma or dot
    let normalized = cleaned;
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastDot !== -1 && lastComma !== -1) {
      normalized =
        lastComma > lastDot
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '');
    } else if (lastComma !== -1) {
      normalized = cleaned.replace(',', '.');
    }
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return sign === 'negative' ? -parsed : parsed;
  };

  const formatMoney = (val: number) => {
    const sign = val < 0 ? '-' : val > 0 ? '+' : '';
    return `${sign}${currencySymbol} ${new Intl.NumberFormat('es-AR', {
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(Math.abs(val))}`;
  };

  const parsedCalibrate = parseSignedAmount(calibrateInput, calibrateSign);
  const parsedOpening = parseSignedAmount(openingInput, openingSign);

  const computedOpeningBalance =
    activeTab === 'calibrate'
      ? parsedCalibrate !== null
        ? calculateCalibratedOpeningBalance(
            parsedCalibrate,
            currentTotals.income,
            currentTotals.expense
          )
        : null
      : parsedOpening;

  const resultingAvailable =
    computedOpeningBalance !== null
      ? Math.round((computedOpeningBalance + currentTotals.balance) * 100) / 100
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedOpeningBalance === null) return;
    setIsSaving(true);
    try {
      await setMonthOpeningBalance({
        month: currentMonth,
        openingBalance: computedOpeningBalance,
        currency: activeCurrency,
        mode: activeTab === 'calibrate' ? 'calibrated' : 'manual',
        note:
          note.trim() ||
          (activeTab === 'calibrate'
            ? `Calibrado con saldo real (${monthLabel})`
            : `Saldo inicial ${monthLabel}`),
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleClear = async () => {
    setIsSaving(true);
    try {
      await clearMonthOpeningBalance(currentMonth);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Saldo inicial y calibración"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-surface border-t sm:border border-surfaceBorder rounded-t-3xl sm:rounded-3xl w-full max-w-md p-5 pb-safe shadow-2xl flex flex-col gap-4 max-h-[92vh] overflow-y-auto animate-sheetUp"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-surfaceBorder/70 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
              <Scale className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Disponible Real · {monthLabel}</h2>
              <p className="text-xs text-slate-400">
                Arrastre y calibración sin tocar tus categorías
              </p>
            </div>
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

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 p-1 bg-surfaceElevated border border-surfaceBorder rounded-2xl gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('calibrate')}
            className={`py-2 min-h-[38px] text-xs font-bold rounded-xl transition-colors active-press ${
              activeTab === 'calibrate'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Calibrar con saldo hoy
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('opening')}
            className={`py-2 min-h-[38px] text-xs font-bold rounded-xl transition-colors active-press ${
              activeTab === 'opening'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Saldo inicial (día 1)
          </button>
        </div>

        <form onSubmit={handleSave} className="flex flex-col gap-3.5">
          {activeTab === 'calibrate' ? (
            <div className="flex flex-col gap-2">
              <label
                htmlFor="calibrate-balance-input"
                className="text-xs font-semibold text-slate-200"
              >
                ¿Cuánta plata real ves hoy en tu cuenta ({activeCurrency})?
              </label>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalibrateSign('positive')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-colors active-press ${
                    calibrateSign === 'positive'
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                      : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                  }`}
                >
                  A favor (+)
                </button>
                <button
                  type="button"
                  onClick={() => setCalibrateSign('negative')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-colors active-press ${
                    calibrateSign === 'negative'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                      : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                  }`}
                >
                  En rojo / Descubierto (-)
                </button>
              </div>

              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-sm font-bold text-slate-400">
                  {calibrateSign === 'negative' ? `-${currencySymbol}` : currencySymbol}
                </span>
                <input
                  id="calibrate-balance-input"
                  type="text"
                  inputMode="decimal"
                  value={calibrateInput}
                  onChange={(e) => setCalibrateInput(e.target.value)}
                  placeholder="876393.60"
                  className="w-full bg-background border border-surfaceBorder rounded-xl pl-12 pr-3.5 py-2.5 text-base font-mono font-bold text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Calculamos automáticamente el arrastre para que tu disponible coincida con tu
                cuenta real sin inventar gastos falsos.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <label
                htmlFor="opening-balance-input"
                className="text-xs font-semibold text-slate-200"
              >
                ¿Con cuánto arrancaste el 1 de {monthLabel} ({activeCurrency})?
              </label>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setOpeningSign('positive')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-colors active-press ${
                    openingSign === 'positive'
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                      : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                  }`}
                >
                  Saldo a favor (+)
                </button>
                <button
                  type="button"
                  onClick={() => setOpeningSign('negative')}
                  className={`py-2 text-xs font-bold rounded-xl border transition-colors active-press ${
                    openingSign === 'negative'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                      : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                  }`}
                >
                  Descubierto (-)
                </button>
              </div>

              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-sm font-bold text-slate-400">
                  {openingSign === 'negative' ? `-${currencySymbol}` : currencySymbol}
                </span>
                <input
                  id="opening-balance-input"
                  type="text"
                  inputMode="decimal"
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                  placeholder="676139.09"
                  className="w-full bg-background border border-surfaceBorder rounded-xl pl-12 pr-3.5 py-2.5 text-base font-mono font-bold text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Ideal si venías con descubierto del mes anterior o saldo guardado. A partir del
                próximo mes se arrastra solo.
              </p>
            </div>
          )}

          {/* Optional Note */}
          <div className="flex flex-col gap-1">
            <label htmlFor="carryover-note" className="text-xs font-semibold text-slate-300">
              Referencia opcional
            </label>
            <input
              id="carryover-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder={
                activeTab === 'calibrate'
                  ? 'Ej: Saldo Santander al 08/12'
                  : 'Ej: Descubierto al cierre del mes anterior'
              }
              className="w-full bg-background border border-surfaceBorder rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {/* Live Calculation Preview */}
          {computedOpeningBalance !== null && resultingAvailable !== null && (
            <div className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3 flex flex-col gap-1.5 text-xs tabular-nums">
              <div className="flex items-center justify-between text-slate-400">
                <span>Saldo inicial {monthLabel}:</span>
                <span
                  className={`font-mono font-semibold ${
                    computedOpeningBalance < 0 ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {formatMoney(computedOpeningBalance)}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Flujo del mes (ingresos − gastos):</span>
                <span className="font-mono font-semibold text-slate-200">
                  {formatMoney(currentTotals.balance)}
                </span>
              </div>
              <div className="pt-1.5 mt-0.5 border-t border-surfaceBorder/80 flex items-center justify-between">
                <span className="font-bold text-white">Disponible Real:</span>
                <span
                  className={`font-mono text-sm font-extrabold ${
                    resultingAvailable < 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {formatMoney(resultingAvailable)}
                </span>
              </div>
            </div>
          )}

          {/* Friendly rollover info */}
          <div className="flex items-start gap-2 p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-[11px] text-indigo-200 leading-relaxed">
            <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-indigo-400" />
            <span>
              Tus gastos por categoría no se modifican. Cuando cambie el mes, Focus Budget
              arrastrará tu saldo automáticamente.
            </span>
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="submit"
              disabled={computedOpeningBalance === null || isSaving}
              className="w-full py-3 min-h-[44px] bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-2xl flex items-center justify-center gap-1.5 active-press transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>{isSaving ? 'Guardando...' : 'Guardar ajuste'}</span>
            </button>

            {currentCarryover.directAnchor && (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleClear}
                className="w-full py-2.5 min-h-[40px] bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 hover:text-white text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1.5 active-press transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                <span>Quitar ajuste manual de {monthLabel}</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
