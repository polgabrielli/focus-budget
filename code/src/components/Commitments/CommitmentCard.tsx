import React, { useState, useEffect, useCallback } from 'react';
import { type Commitment, type Transaction } from '../../types';
import { useBudget } from '../../context/BudgetContext';
import { calculateDueUrgency } from '../../services/calendarService';
import { PayCommitmentModal } from './PayCommitmentModal';
import { NewCommitmentModal } from './NewCommitmentModal';
import {
  CheckCircle2,
  Trash2,
  Calendar,
  Layers,
  ArrowRight,
  HandCoins,
  Pencil,
  History,
  ChevronDown,
  ChevronUp,
  PlusCircle,
  StickyNote,
} from 'lucide-react';

interface CommitmentCardProps {
  commitment: Commitment;
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export const CommitmentCard: React.FC<CommitmentCardProps> = ({ commitment }) => {
  const {
    deleteCommitment,
    addAmountToCommitment,
    getCommitmentPayments,
    deleteTransaction,
  } = useBudget();

  const [isPayOpen, setIsPayOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Inline "+ Sumar deuda" quick form
  const [isAddingMore, setIsAddingMore] = useState(false);
  const [extraAmountStr, setExtraAmountStr] = useState('');
  const [extraNote, setExtraNote] = useState('');

  // Expandable payment history per person/debt
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [payments, setPayments] = useState<Transaction[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const isDebt = commitment.type === 'debt';
  const symbol = commitment.currency === 'ARS' ? '$' : 'US$';
  const remaining = Math.max(0, commitment.totalAmount - commitment.paidAmount);
  const percentPaid =
    commitment.totalAmount > 0
      ? Math.min(100, Math.round((commitment.paidAmount / commitment.totalAmount) * 100))
      : 100;

  const urgency =
    !commitment.isCompleted && commitment.dueDate
      ? calculateDueUrgency(commitment.dueDate)
      : null;

  const formatAmount = (val: number) => {
    return new Intl.NumberFormat('es-AR', {
      maximumFractionDigits: 0,
    }).format(val);
  };

  const loadPayments = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const list = await getCommitmentPayments(commitment.id);
      setPayments(list);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [getCommitmentPayments, commitment.id]);

  useEffect(() => {
    if (isHistoryOpen) {
      void loadPayments();
    }
  }, [isHistoryOpen, commitment.paidAmount, commitment.updatedAt, loadPayments]);

  const handleAddExtraAmount = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(extraAmountStr.replace(',', '.')) || 0;
    if (parsed <= 0) return;
    await addAmountToCommitment(commitment.id, parsed, extraNote.trim() || undefined);
    setExtraAmountStr('');
    setExtraNote('');
    setIsAddingMore(false);
  };

  return (
    <>
      <div
        className={`p-4 rounded-2xl border transition-colors flex flex-col gap-3 ${
          commitment.isCompleted
            ? 'bg-surface/60 border-surfaceBorder opacity-80'
            : 'bg-surface border-surfaceBorder hover:border-slate-600'
        }`}
      >
        {/* Top Header Row */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                isDebt
                  ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                  : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
              }`}
            >
              {commitment.counterpart.charAt(0).toUpperCase()}
            </div>

            <div className="flex flex-col min-w-0">
              <span className="text-sm font-bold text-white truncate">
                {commitment.title}
              </span>
              <span className="text-xs font-medium text-slate-300 truncate">
                {commitment.counterpart}
              </span>
            </div>
          </div>

          {/* Status or Edit / Delete */}
          <div className="flex items-center gap-1 shrink-0">
            {commitment.isCompleted ? (
              <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Saldado</span>
              </span>
            ) : showDeleteConfirm ? (
              <div className="flex items-center gap-1 bg-rose-950/90 p-1 rounded-xl border border-rose-500/40 animate-fadeIn">
                <button
                  type="button"
                  onClick={() => deleteCommitment(commitment.id)}
                  className="px-2.5 py-1 min-h-[30px] text-xs font-bold text-white bg-rose-600 rounded-lg active-press"
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(false)}
                  aria-label="Cancelar eliminación"
                  className="px-2 py-1 min-h-[30px] text-xs text-slate-300 hover:text-white"
                >
                  ✕
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditOpen(true)}
                  className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl transition-colors active-press"
                  title="Editar compromiso"
                  aria-label={`Editar ${commitment.title}`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-rose-400 rounded-xl transition-colors active-press"
                  title="Eliminar compromiso"
                  aria-label="Eliminar compromiso"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Notes / Alias preview if set */}
        {commitment.notes && (
          <div className="flex items-start gap-1.5 text-[11px] text-slate-400 bg-background/60 border border-surfaceBorder/70 rounded-xl px-2.5 py-1.5">
            <StickyNote className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
            <span className="break-words">{commitment.notes}</span>
          </div>
        )}

        {/* Amount & Progress details */}
        <div className="flex items-baseline justify-between pt-1 tabular-nums">
          <div>
            <span className="text-xs text-slate-400 block">
              {commitment.isCompleted
                ? 'Total liquidado'
                : isDebt
                ? 'Resta pagar'
                : 'Resta cobrar'}
            </span>
            <div className="flex items-baseline gap-1 mt-0.5">
              <span className="text-xs font-semibold text-slate-400">{symbol}</span>
              <span className="text-xl font-extrabold font-mono tracking-tight text-slate-100">
                {formatAmount(commitment.isCompleted ? commitment.totalAmount : remaining)}
              </span>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs text-slate-400 block">Progreso</span>
            <span className="text-xs font-bold font-mono text-emerald-400 mt-0.5 block">
              {percentPaid}% ({symbol} {formatAmount(commitment.paidAmount)} /{' '}
              {formatAmount(commitment.totalAmount)})
            </span>
          </div>
        </div>

        {/* Clean Progress Bar */}
        <div className="w-full h-2 bg-background rounded-full overflow-hidden border border-surfaceBorder/80">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              commitment.isCompleted
                ? 'bg-emerald-500'
                : isDebt
                ? 'bg-emerald-500'
                : 'bg-indigo-500'
            }`}
            style={{ width: `${Math.max(4, percentPaid)}%` }}
          />
        </div>

        {/* Inline "+ Sumar monto" form for adding more to an existing person's debt */}
        {isAddingMore && !commitment.isCompleted && (
          <form
            onSubmit={handleAddExtraAmount}
            className="bg-surfaceElevated border border-surfaceBorder rounded-xl p-2.5 flex flex-col gap-2 animate-fadeIn"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-200">
                Sumar nuevo monto a {commitment.counterpart}
              </span>
              <button
                type="button"
                onClick={() => setIsAddingMore(false)}
                className="text-[11px] text-slate-400 hover:text-white px-1"
              >
                Cancelar
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="1"
                value={extraAmountStr}
                onChange={(e) => setExtraAmountStr(e.target.value)}
                placeholder={`Monto (${symbol})`}
                className="w-28 bg-background border border-surfaceBorder rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-white focus:outline-none focus:border-indigo-500"
                required
                autoFocus
              />
              <input
                type="text"
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder="Motivo opcional..."
                className="flex-1 bg-background border border-surfaceBorder rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 min-h-[32px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg active-press"
              >
                Sumar
              </button>
            </div>
          </form>
        )}

        {/* Footer: Installments, Due Date & Actions */}
        <div className="flex items-center justify-between pt-1 text-xs gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 text-slate-400 text-xs tabular-nums flex-wrap">
            {commitment.installmentsTotal && (
              <span className="flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                <span>
                  Cuota {commitment.installmentsPaid || 0}/{commitment.installmentsTotal}
                </span>
              </span>
            )}

            {commitment.dueDate && (
              <span className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-400" />
                <span>Vence: {commitment.dueDate}</span>
                {urgency && urgency.daysDiff <= 7 && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full border ${urgency.badgeClass}`}
                  >
                    {urgency.label}
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            {!commitment.isCompleted && (
              <button
                type="button"
                onClick={() => setIsAddingMore((prev) => !prev)}
                className="flex items-center gap-1 px-2.5 py-2 min-h-[38px] font-semibold text-xs rounded-xl bg-surfaceHighlight/80 hover:bg-surfaceHighlight text-slate-200 border border-surfaceBorder transition-colors active-press"
                title="Sumar otro monto a esta deuda"
              >
                <PlusCircle className="w-3.5 h-3.5 text-indigo-400" />
                <span>Sumar</span>
              </button>
            )}

            {!commitment.isCompleted && (
              <button
                type="button"
                onClick={() => setIsPayOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] font-bold text-xs rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white transition-colors active-press"
              >
                <HandCoins className="w-3.5 h-3.5" />
                <span>
                  {isDebt
                    ? commitment.installmentsTotal
                      ? 'Pagar Cuota'
                      : 'Anotar pago'
                    : 'Registrar Cobro'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Expandable Payment Log per Person/Debt */}
        {(commitment.paidAmount > 0 || isHistoryOpen) && (
          <div className="pt-2 border-t border-surfaceBorder/60 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setIsHistoryOpen((prev) => !prev)}
              className="flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-slate-200 py-1 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-emerald-400" />
                <span>Historial de {isDebt ? 'pagos' : 'cobros'}</span>
              </span>
              {isHistoryOpen ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {isHistoryOpen && (
              <div className="flex flex-col gap-1.5 animate-fadeIn">
                {isLoadingHistory ? (
                  <p className="text-[11px] text-slate-500 py-1">Cargando pagos...</p>
                ) : payments.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-1">
                    No hay registros individuales guardados todavía.
                  </p>
                ) : (
                  payments.map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between gap-2 bg-background/70 border border-surfaceBorder/70 rounded-xl px-3 py-2 text-xs"
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="font-mono font-bold text-emerald-400 tabular-nums">
                          {tx.currency === 'ARS' ? '$' : 'US$'}{' '}
                          {tx.amount.toLocaleString('es-AR')}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate">
                          {formatShortDate(tx.date)}
                          {tx.note ? ` · ${tx.note}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteTransaction(tx.id);
                          await loadPayments();
                        }}
                        className="p-1.5 text-slate-500 hover:text-rose-400 rounded-lg active-press shrink-0"
                        title="Eliminar este pago y revertir saldo"
                        aria-label={`Eliminar pago de ${tx.amount}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pay Modal */}
      {isPayOpen && (
        <PayCommitmentModal
          commitment={commitment}
          onClose={() => setIsPayOpen(false)}
        />
      )}

      {/* Edit Modal */}
      {isEditOpen && (
        <NewCommitmentModal
          initialType={commitment.type}
          commitmentToEdit={commitment}
          onClose={() => setIsEditOpen(false)}
        />
      )}
    </>
  );
};
