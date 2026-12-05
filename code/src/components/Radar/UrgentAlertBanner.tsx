import React from 'react';
import { useBudget } from '../../context/BudgetContext';
import { BellRing, ChevronRight, X } from 'lucide-react';

/**
 * Calm, non-punitive proactive banner shown on the main view when a bill
 * or debt due date is overdue, due today, or due tomorrow.
 */
export const UrgentAlertBanner: React.FC = () => {
  const {
    upcomingAlerts,
    isAlertBannerDismissed,
    dismissAlertBannerToday,
    setActiveView,
  } = useBudget();

  if (isAlertBannerDismissed) return null;

  const urgentAlerts = upcomingAlerts.filter((a) => a.daysDiff <= 1);
  if (urgentAlerts.length === 0) return null;

  const first = urgentAlerts[0];
  const extraCount = urgentAlerts.length - 1;

  const timingText =
    first.daysDiff < 0
      ? 'Tenés un pago pendiente:'
      : first.daysDiff === 0
      ? 'Hoy vence:'
      : 'Mañana vence:';

  const targetView = first.kind === 'commitment' ? 'commitments' : 'reminders';

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full max-w-md mx-auto px-4 mb-2 animate-fadeIn"
    >
      <div className="bg-amber-500/12 border border-amber-500/35 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setActiveView(targetView)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left active-press"
        >
          <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
            <BellRing className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[11px] font-semibold text-amber-300 block">
              {timingText}
            </span>
            <span className="text-xs font-bold text-white truncate block">
              {first.title}
              {extraCount > 0 ? ` (+${extraCount} más)` : ''}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-amber-300 shrink-0" />
        </button>

        <button
          type="button"
          onClick={dismissAlertBannerToday}
          aria-label="Ocultar aviso por hoy"
          title="Ocultar por hoy"
          className="p-1.5 text-slate-400 hover:text-white rounded-lg shrink-0 active-press"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
