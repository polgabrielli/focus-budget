import React, { useState } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { Calendar, SlidersHorizontal, ChevronLeft, ChevronRight, Bell } from 'lucide-react';
import { ReportsAndAiModal } from '../Export/ReportsAndAiModal';

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const HeaderBar: React.FC = () => {
  const {
    activeView,
    setActiveView,
    datePreset,
    setDatePreset,
    shiftMonth,
    selectedDate,
    upcomingAlerts,
  } = useBudget();

  const urgentAlertsCount = upcomingAlerts.filter((a) => a.daysDiff <= 3).length;

  const [isReportsOpen, setIsReportsOpen] = useState(false);

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value) {
      setDatePreset('custom', e.target.value);
    }
  };

  const formattedCustomDate = () => {
    if (datePreset === 'today') return 'Hoy';
    if (datePreset === 'yesterday') return 'Ayer';
    const [, month, day] = selectedDate.split('-');
    return `${day}/${month}`;
  };

  const formattedMonthLabel = () => {
    const [yearStr, monthStr] = selectedDate.split('-');
    const monthIndex = Math.max(0, Math.min(11, parseInt(monthStr, 10) - 1));
    return `${MONTH_NAMES[monthIndex]} ${yearStr}`;
  };

  const desktopViewTitle =
    activeView === 'reminders'
      ? 'Radar y Calendario'
      : activeView === 'commitments'
      ? 'Compromisos'
      : 'Pulso Mensual';

  return (
    <>
      <div className="w-full lg:sticky lg:top-0 lg:z-20 lg:bg-background/85 lg:backdrop-blur-md lg:border-b lg:border-surfaceBorder/70">
        <header className="w-full max-w-md lg:max-w-5xl mx-auto px-4 lg:px-6 pt-3 pb-1.5 lg:py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 lg:gap-4">
          {/* Top row on mobile; unwrapped via lg:contents on desktop for a single 3-zone toolbar */}
          <div className="flex items-center justify-between gap-2 lg:contents">
            <div className="flex items-center gap-2 min-w-0 lg:order-1 lg:shrink-0">
              <h1 className="text-base font-bold tracking-tight text-slate-100 truncate lg:hidden">
                Focus Budget
              </h1>
              <h2 className="hidden lg:block text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">
                {desktopViewTitle}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 lg:order-3 lg:gap-2">
              {/* Quick Alerts / Radar Shortcut */}
              <button
                type="button"
                onClick={() => setActiveView('reminders')}
                className="relative p-2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg lg:rounded-xl bg-surface hover:bg-surfaceHighlight text-slate-300 hover:text-white border border-surfaceBorder active-press"
                title="Ver alertas y notificaciones de vencimientos"
                aria-label="Ver alertas de vencimientos"
              >
                <Bell className={`w-4 h-4 ${urgentAlertsCount > 0 ? 'text-amber-400' : 'text-slate-400'}`} />
                {urgentAlertsCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 bg-amber-500 text-amber-950 rounded-full text-[10px] font-bold tabular-nums flex items-center justify-center ring-2 ring-background">
                    {urgentAlertsCount}
                  </span>
                )}
              </button>

              {/* Reports, Import/Export, AI & Backup trigger */}
              <button
                type="button"
                onClick={() => setIsReportsOpen(true)}
                className="flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 min-h-[34px] rounded-lg lg:rounded-xl text-xs font-semibold bg-surface hover:bg-surfaceHighlight text-slate-200 border border-surfaceBorder active-press whitespace-nowrap"
                title="Importar y exportar Excel/CSV, Prompt para IA y Sincronización"
                aria-label="Abrir datos, IA y respaldo"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                <span>Datos e IA</span>
              </button>
            </div>
          </div>

          {/* Month Navigation & Fast Date Selector (Only on Main Dial View) */}
          {activeView === 'dial' && (
            <div className="flex items-center justify-between gap-2 lg:order-2 lg:justify-center lg:gap-2.5">
              {/* Month Stepper */}
              <div className="flex items-center bg-surface rounded-xl border border-surfaceBorder p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="p-2 text-slate-400 hover:text-white rounded-lg active-press"
                  aria-label="Mes anterior"
                  title="Mes anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-1.5 lg:px-2 text-xs font-semibold text-slate-200 tabular-nums min-w-[92px] lg:min-w-[104px] text-center whitespace-nowrap">
                  {formattedMonthLabel()}
                </span>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="p-2 text-slate-400 hover:text-white rounded-lg active-press"
                  aria-label="Mes siguiente"
                  title="Mes siguiente"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* 1-Touch Fast Date Selector */}
              <div className="flex items-center bg-surface p-1 rounded-xl border border-surfaceBorder flex-1 lg:flex-none gap-1">
                <button
                  type="button"
                  onClick={() => setDatePreset('today')}
                  className={`flex-1 lg:flex-none lg:px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg transition-colors active-press whitespace-nowrap ${
                    datePreset === 'today'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Hoy
                </button>

                <button
                  type="button"
                  onClick={() => setDatePreset('yesterday')}
                  className={`flex-1 lg:flex-none lg:px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg transition-colors active-press whitespace-nowrap ${
                    datePreset === 'yesterday'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Ayer
                </button>

                {/* Accessible Label wrapping native date input */}
                <label
                  className={`flex-1 lg:flex-none lg:px-3 py-1.5 px-2 min-h-[34px] text-xs font-semibold rounded-lg transition-colors active-press flex items-center justify-center gap-1.5 relative cursor-pointer whitespace-nowrap ${
                    datePreset === 'custom'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span className="tabular-nums">
                    {datePreset === 'custom' ? formattedCustomDate() : 'Fecha'}
                  </span>
                  <input
                    type="date"
                    aria-label="Elegir fecha específica"
                    value={selectedDate}
                    onChange={handleDateChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          )}
        </header>
      </div>

      {/* Reports & AI Modal */}
      {isReportsOpen && <ReportsAndAiModal onClose={() => setIsReportsOpen(false)} />}
    </>
  );
};
