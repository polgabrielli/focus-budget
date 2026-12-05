import React, { useState, useMemo } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { type CommitmentType } from '../../types';
import { convertAmount } from '../../services/currencyService';
import { FreedomProgressBar } from './FreedomProgressBar';
import { CommitmentCard } from './CommitmentCard';
import { NewCommitmentModal } from './NewCommitmentModal';
import { Plus, CheckCircle, Users } from 'lucide-react';

export const CommitmentsView: React.FC = () => {
  const { commitments, activeCurrency, exchangeRate } = useBudget();
  const [activeTab, setActiveTab] = useState<CommitmentType>('debt');
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);

  const tabActiveCommitments = useMemo(
    () => commitments.filter((c) => c.type === activeTab && !c.isCompleted),
    [commitments, activeTab]
  );

  // Unique people in the current tab with active debts/credits
  const peopleList = useMemo(() => {
    const counts = new Map<string, { displayName: string; count: number; remaining: number }>();
    const rate = exchangeRate?.venta || 1400;

    for (const c of tabActiveCommitments) {
      const name = c.counterpart.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const rem = convertAmount(
        Math.max(0, c.totalAmount - c.paidAmount),
        c.currency,
        activeCurrency,
        rate
      );
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
        existing.remaining += rem;
      } else {
        counts.set(key, { displayName: name, count: 1, remaining: rem });
      }
    }
    return Array.from(counts.values()).sort((a, b) => b.remaining - a.remaining);
  }, [tabActiveCommitments, activeCurrency, exchangeRate]);

  // Reset person filter if switching tabs and person no longer exists
  const effectivePerson =
    selectedPerson &&
    peopleList.some((p) => p.displayName.toLowerCase() === selectedPerson.toLowerCase())
      ? selectedPerson
      : null;

  const activeCommitments = effectivePerson
    ? tabActiveCommitments.filter(
        (c) => c.counterpart.trim().toLowerCase() === effectivePerson.toLowerCase()
      )
    : tabActiveCommitments;

  const completedCommitments = commitments.filter(
    (c) =>
      c.type === activeTab &&
      c.isCompleted &&
      (!effectivePerson ||
        c.counterpart.trim().toLowerCase() === effectivePerson.toLowerCase())
  );

  const totalDebtsCount = commitments.filter((c) => c.type === 'debt' && !c.isCompleted).length;
  const totalCreditsCount = commitments.filter((c) => c.type === 'credit' && !c.isCompleted).length;

  const selectedPersonSummary = effectivePerson
    ? peopleList.find((p) => p.displayName.toLowerCase() === effectivePerson.toLowerCase())
    : null;
  const symbol = activeCurrency === 'ARS' ? '$' : 'US$';

  return (
    <div className="w-full max-w-md mx-auto px-4 flex flex-col gap-4 pb-24">
      {/* Tab Switcher: Debo vs Me deben */}
      <div className="grid grid-cols-2 p-1 bg-surface border border-surfaceBorder rounded-2xl gap-1">
        <button
          type="button"
          onClick={() => {
            setActiveTab('debt');
            setSelectedPerson(null);
          }}
          className={`py-2.5 px-3 min-h-[42px] rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors active-press ${
            activeTab === 'debt'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>Debo</span>
          {totalDebtsCount > 0 && (
            <span className="px-2 py-0.5 bg-black/25 text-white rounded-full text-xs tabular-nums">
              {totalDebtsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('credit');
            setSelectedPerson(null);
          }}
          className={`py-2.5 px-3 min-h-[42px] rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors active-press ${
            activeTab === 'credit'
              ? 'bg-indigo-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>Me deben</span>
          {totalCreditsCount > 0 && (
            <span className="px-2 py-0.5 bg-black/25 text-white rounded-full text-xs tabular-nums">
              {totalCreditsCount}
            </span>
          )}
        </button>
      </div>

      {/* Freedom & Progress Bar */}
      <FreedomProgressBar type={activeTab} />

      {/* Person Filter Bar (shown when there are 2+ people to filter easily) */}
      {peopleList.length >= 2 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-0.5" />
            <button
              type="button"
              onClick={() => setSelectedPerson(null)}
              className={`px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-semibold shrink-0 border transition-colors active-press ${
                !effectivePerson
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-surface text-slate-300 border-surfaceBorder hover:text-white'
              }`}
            >
              Todas ({tabActiveCommitments.length})
            </button>
            {peopleList.map((person) => {
              const isSelected =
                effectivePerson?.toLowerCase() === person.displayName.toLowerCase();
              return (
                <button
                  key={person.displayName}
                  type="button"
                  onClick={() =>
                    setSelectedPerson(isSelected ? null : person.displayName)
                  }
                  className={`px-3 py-1.5 min-h-[32px] rounded-xl text-xs font-semibold shrink-0 border transition-colors active-press ${
                    isSelected
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-surface text-slate-300 border-surfaceBorder hover:text-white'
                  }`}
                >
                  {person.displayName} ({person.count})
                </button>
              );
            })}
          </div>

          {selectedPersonSummary && (
            <div className="bg-surfaceElevated border border-indigo-500/30 rounded-xl px-3.5 py-2 flex items-center justify-between text-xs animate-fadeIn">
              <span className="text-slate-300">
                Total pendiente {activeTab === 'debt' ? 'con' : 'de'}{' '}
                <strong className="text-white">{selectedPersonSummary.displayName}</strong>
              </span>
              <span className="font-mono font-bold text-indigo-300 tabular-nums">
                {symbol} {Math.round(selectedPersonSummary.remaining).toLocaleString('es-AR')}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Header of Active Commitments */}
      <div className="flex items-center justify-between px-0.5">
        <h3 className="text-xs font-semibold text-slate-300">
          {activeTab === 'debt' ? 'Deudas y Compromisos por Pagar' : 'Préstamos por Cobrar'}
        </h3>
        <button
          type="button"
          onClick={() => setIsNewModalOpen(true)}
          className="flex items-center gap-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 min-h-[38px] rounded-xl active-press"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>Nuevo</span>
        </button>
      </div>

      {/* List of Active Commitments */}
      <div className="flex flex-col gap-3">
        {activeCommitments.length === 0 ? (
          <div className="bg-surface border border-surfaceBorder rounded-2xl p-7 text-center flex flex-col items-center justify-center gap-2">
            <p className="text-sm font-semibold text-white">
              {activeTab === 'debt'
                ? '¡No tenés deudas activas registradas!'
                : 'No tenés préstamos pendientes de cobro.'}
            </p>
            <p className="text-xs text-slate-400 max-w-xs">
              {activeTab === 'debt'
                ? 'Disfrutá de tu tranquilidad o registrá una deuda con una persona para ir anotando cada pago.'
                : 'Si prestás dinero a amigos o familiares, registralo acá para llevar la cuenta clara.'}
            </p>
            <button
              type="button"
              onClick={() => setIsNewModalOpen(true)}
              className="mt-2 flex items-center gap-1.5 px-4 py-2.5 min-h-[40px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl active-press"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar compromiso</span>
            </button>
          </div>
        ) : (
          activeCommitments.map((commitment) => (
            <CommitmentCard key={commitment.id} commitment={commitment} />
          ))
        )}
      </div>

      {/* Completed Section (Accordion) */}
      {completedCommitments.length > 0 && (
        <div className="mt-2 pt-3 border-t border-surfaceBorder/60 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowCompleted(!showCompleted)}
            className="flex items-center justify-between text-xs font-semibold text-slate-400 hover:text-white px-1 py-2"
          >
            <div className="flex items-center gap-1.5">
              <CheckCircle className="w-4 h-4 text-emerald-400" />
              <span>Compromisos ya saldados ({completedCommitments.length})</span>
            </div>
            <span className="text-xs underline">
              {showCompleted ? 'Ocultar' : 'Ver historial'}
            </span>
          </button>

          {showCompleted && (
            <div className="flex flex-col gap-3 animate-fadeIn">
              {completedCommitments.map((commitment) => (
                <CommitmentCard key={commitment.id} commitment={commitment} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* New Commitment Modal */}
      {isNewModalOpen && (
        <NewCommitmentModal
          initialType={activeTab}
          onClose={() => setIsNewModalOpen(false)}
        />
      )}
    </div>
  );
};
