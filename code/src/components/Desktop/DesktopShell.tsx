import React, { useCallback, useEffect, useState } from 'react';
import { useBudget } from '../../context/BudgetContext';
import {
  getDesktopBridge,
  isElectronDesktop,
  runDesktopCalendarSync,
} from '../../services/desktopBridge';
import { applyRemoteDelta, extractDeltaSince } from '../../services/syncMergeService';
import {
  type DesktopLockState,
  type DesktopServerStatus,
  type GoogleCalendarStatus,
} from '../../types';
import { HeaderBar } from '../Header/HeaderBar';
import { BudgetDial } from '../Dial/BudgetDial';
import { CategoryGrid } from '../Categories/CategoryGrid';
import { CategoryManagerModal } from '../Categories/CategoryManagerModal';
import { KeypadBottomSheet } from '../Keypad/NumericKeypad';
import { RecentTransactionsList } from '../Transactions/RecentTransactionsList';
import { CommitmentsView } from '../Commitments/CommitmentsView';
import { RemindersView } from '../Radar/RemindersView';
import { RadarWidget } from '../Radar/RadarWidget';
import { UrgentAlertBanner } from '../Radar/UrgentAlertBanner';
import { BottomNav } from '../Navigation/BottomNav';
import { UndoToast } from '../Common/UndoToast';
import { ReportsAndAiModal } from '../Export/ReportsAndAiModal';
import { DesktopLockScreen } from './DesktopLockScreen';
import { DesktopSyncView } from './DesktopSyncView';
import {
  CalendarCheck2,
  Clock,
  HandCoins,
  Lock,
  PieChart,
  Plus,
  Settings2,
  SlidersHorizontal,
  Wifi,
} from 'lucide-react';

type DesktopNavView = 'dial' | 'reminders' | 'commitments' | 'sync';

export const DesktopShell: React.FC = () => {
  const {
    activeView,
    setActiveView,
    activeCategories,
    activeReminders,
    commitments,
    upcomingAlerts,
    notificationSettings,
    openKeypad,
    openCategoryManager,
    refreshData,
  } = useBudget();

  const bridge = getDesktopBridge();
  const isDesktopApp = isElectronDesktop();

  const [desktopTab, setDesktopTab] = useState<DesktopNavView>('dial');
  const [isReportsOpen, setIsReportsOpen] = useState(false);
  const [lockState, setLockState] = useState<DesktopLockState | null>(null);
  const [serverStatus, setServerStatus] = useState<DesktopServerStatus | null>(null);
  const [calStatus, setCalStatus] = useState<GoogleCalendarStatus | null>(null);

  const navigateTo = useCallback(
    (view: DesktopNavView) => {
      setDesktopTab(view);
      if (view !== 'sync') {
        setActiveView(view);
      }
    },
    [setActiveView]
  );

  // Sync activeView changes coming from child components (e.g. HeaderBar / UrgentAlertBanner)
  useEffect(() => {
    if (desktopTab !== 'sync' && desktopTab !== activeView) {
      setDesktopTab(activeView);
    }
  }, [activeView, desktopTab]);

  // Wire Electron IPC: LAN Sync Merge Handler, Google Calendar Trigger, Lock State, Quick Actions
  useEffect(() => {
    if (!bridge) return;

    const loadDesktopStatus = async () => {
      const [ls, srv, cal] = await Promise.all([
        bridge.security.getLockState(),
        bridge.sync.getServerStatus(),
        bridge.calendar.getStatus(),
      ]);
      setLockState(ls);
      setServerStatus(srv);
      setCalStatus(cal);
    };

    void loadDesktopStatus();

    const unsubLock = bridge.security.onLockChanged((next) => setLockState(next));
    const unsubState = bridge.sync.onStateChanged(() => {
      void bridge.sync.getServerStatus().then(setServerStatus);
    });

    const unsubMerge = bridge.sync.onMergeRequest((req) => {
      void (async () => {
        try {
          const result = await applyRemoteDelta(req.delta, {
            allowDestructive: req.allowDestructive,
          });
          const desktopId = (await bridge.sync.getServerStatus()).desktopId;
          const desktopDelta = await extractDeltaSince(desktopId, req.clientLastSyncAt);
          const serverCursor = new Date().toISOString();

          bridge.sync.sendMergeResponse({
            requestId: req.requestId,
            status: result.applied ? 'applied' : 'pending_destructive_approval',
            desktopDelta,
            serverCursor,
            destructiveInfo: result.applied
              ? undefined
              : {
                  proposedDeletions: result.destructiveGuard.proposedDeletions,
                  totalLocalRecords: result.destructiveGuard.totalLocalActive,
                  deletionRatio: result.destructiveGuard.deletionRatio,
                },
          });

          if (result.applied) {
            await refreshData();
            // Auto-propagate newly synced reminders to Google Calendar if connected
            const cs = await bridge.calendar.getStatus();
            if (cs.connected) {
              try {
                await runDesktopCalendarSync(notificationSettings.leadDays);
                await refreshData();
                setCalStatus(await bridge.calendar.getStatus());
              } catch {
                // Non-fatal background calendar sync
              }
            }
          }
        } catch (err) {
          console.error('Desktop merge handler error:', err);
        }
      })();
    });

    const unsubCalTrigger = bridge.calendar.onTriggerSync(() => {
      void (async () => {
        try {
          await runDesktopCalendarSync(notificationSettings.leadDays);
          await refreshData();
          setCalStatus(await bridge.calendar.getStatus());
        } catch {
          // Non-fatal background sync error
        }
      })();
    });

    const unsubQuick = bridge.settings.onQuickAction((action) => {
      if (action === 'new-expense') {
        navigateTo('dial');
        openKeypad({});
      } else if (action === 'open-radar') {
        navigateTo('reminders');
      } else if (action === 'open-sync') {
        navigateTo('sync');
      }
    });

    return () => {
      unsubLock();
      unsubState();
      unsubMerge();
      unsubCalTrigger();
      unsubQuick();
    };
  }, [bridge, navigateTo, notificationSettings.leadDays, openKeypad, refreshData]);

  // Privacy-strict Windows native notifications (NO monetary amounts or notes sent to OS)
  useEffect(() => {
    if (!bridge || !notificationSettings.enabled) return;
    const dueNow = upcomingAlerts
      .filter((a) => a.daysDiff <= 0 || notificationSettings.leadDays.includes(a.daysDiff))
      .map((a) => ({
        id: a.id,
        title: a.title,
        dueDate: a.dueDate,
        daysDiff: a.daysDiff,
        kind: a.kind,
      }));
    if (dueNow.length > 0) {
      void bridge.settings.notifyDueAlerts(dueNow);
    }
  }, [bridge, upcomingAlerts, notificationSettings]);

  // ADHD-friendly Desktop keyboard shortcuts (N = quick entry, 1-8 = direct category)
  useEffect(() => {
    if (!isDesktopApp) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        navigateTo('dial');
        openKeypad({});
      } else if (e.key >= '1' && e.key <= '8') {
        const idx = parseInt(e.key, 10) - 1;
        const cat = activeCategories[idx];
        if (cat) {
          e.preventDefault();
          navigateTo('dial');
          openKeypad({ categoryId: cat.id });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDesktopApp, activeCategories, navigateTo, openKeypad]);

  const activeDebtsCount = commitments.filter((c) => c.type === 'debt' && !c.isCompleted).length;

  if (lockState?.locked) {
    return (
      <DesktopLockScreen
        onUnlocked={() => setLockState((prev) => (prev ? { ...prev, locked: false } : prev))}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background text-slate-100 flex flex-col lg:flex-row safe-area-bottom">
      {/* Desktop Left Sidebar (visible on >=1024px / Electron Desktop) */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-surface border-r border-surfaceBorder p-4 justify-between sticky top-0 h-screen">
        <div className="flex flex-col gap-5">
          {/* Brand */}
          <div className="flex items-center justify-between px-1">
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-white">Focus Budget</h1>
              <p className="text-[11px] text-slate-400">
                {isDesktopApp ? 'Windows Desktop · Offline-First' : 'Finanzas Personales'}
              </p>
            </div>
            {lockState?.hasPin && bridge && (
              <button
                type="button"
                onClick={() => void bridge.security.lockNow()}
                title="Bloquear app"
                className="p-2 rounded-xl bg-surfaceElevated hover:bg-surfaceHighlight text-slate-400 hover:text-white border border-surfaceBorder"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Primary Quick Add Button (Shortcut N) */}
          <button
            type="button"
            onClick={() => {
              navigateTo('dial');
              openKeypad({});
            }}
            className="w-full py-2.5 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-between active-press transition-colors"
          >
            <span className="flex items-center gap-2">
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Nuevo movimiento</span>
            </span>
            {isDesktopApp && (
              <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/60 font-mono">N</kbd>
            )}
          </button>

          {/* Navigation Links */}
          <nav className="flex flex-col gap-1" aria-label="Navegación de escritorio">
            <button
              type="button"
              onClick={() => navigateTo('dial')}
              className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                desktopTab === 'dial'
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-white hover:bg-surfaceElevated'
              }`}
            >
              <PieChart className="w-4 h-4" />
              <span>Pulso Mensual</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('reminders')}
              className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                desktopTab === 'reminders'
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-white hover:bg-surfaceElevated'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Clock className="w-4 h-4" />
                <span>Radar y Calendario</span>
              </span>
              {activeReminders.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-amber-950 text-[10px] font-bold tabular-nums">
                  {activeReminders.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateTo('commitments')}
              className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                desktopTab === 'commitments'
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-white hover:bg-surfaceElevated'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <HandCoins className="w-4 h-4" />
                <span>Compromisos</span>
              </span>
              {activeDebtsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-surfaceHighlight text-slate-200 text-[10px] font-semibold tabular-nums">
                  {activeDebtsCount}
                </span>
              )}
            </button>

            {isDesktopApp && (
              <button
                type="button"
                onClick={() => navigateTo('sync')}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                  desktopTab === 'sync'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-slate-400 hover:text-white hover:bg-surfaceElevated'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Wifi className="w-4 h-4" />
                  <span>Sync QR & Seguridad</span>
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    serverStatus?.running ? 'bg-emerald-400' : 'bg-slate-600'
                  }`}
                />
              </button>
            )}
          </nav>

          {/* Secondary Utility Actions */}
          <div className="pt-3 border-t border-surfaceBorder flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setIsReportsOpen(true)}
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-surfaceElevated flex items-center gap-2.5"
            >
              <SlidersHorizontal className="w-4 h-4 text-indigo-400" />
              <span>Excel / CSV e IA Local</span>
            </button>

            <button
              type="button"
              onClick={() => openCategoryManager()}
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-surfaceElevated flex items-center gap-2.5"
            >
              <Settings2 className="w-4 h-4 text-slate-400" />
              <span>Categorías y Chips</span>
            </button>
          </div>
        </div>

        {/* Live Desktop Status Footer */}
        {isDesktopApp && (
          <div className="bg-background border border-surfaceBorder rounded-xl p-3 flex flex-col gap-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 flex items-center gap-1.5">
                <Wifi className="w-3 h-3 text-emerald-400" />
                <span>LAN HTTPS</span>
              </span>
              <span
                className={
                  serverStatus?.running ? 'text-emerald-300 font-semibold' : 'text-slate-500'
                }
              >
                {serverStatus?.running ? 'Activo' : 'Pausado'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 flex items-center gap-1.5">
                <CalendarCheck2 className="w-3 h-3 text-indigo-400" />
                <span>Google Cal</span>
              </span>
              <span
                className={calStatus?.connected ? 'text-emerald-300 font-semibold' : 'text-slate-500'}
              >
                {calStatus?.connected ? 'Conectado' : 'Sin vincular'}
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col items-center min-w-0">
        {desktopTab !== 'sync' && <HeaderBar />}

        {desktopTab === 'sync' && isDesktopApp ? (
          <main className="w-full flex-1 animate-fadeIn">
            <DesktopSyncView />
          </main>
        ) : activeView === 'dial' ? (
          <main className="w-full max-w-md lg:max-w-5xl mx-auto flex flex-col lg:grid lg:grid-cols-12 lg:gap-6 lg:px-6 lg:pt-4 items-center lg:items-start animate-fadeIn">
            <div className="w-full lg:col-span-6 flex flex-col items-center">
              <UrgentAlertBanner />
              <BudgetDial />
              <CategoryGrid mode="launcher" />
            </div>
            <div className="w-full lg:col-span-6 flex flex-col items-center">
              <RadarWidget />
              <RecentTransactionsList />
            </div>
          </main>
        ) : activeView === 'reminders' ? (
          <main className="w-full mt-2 lg:mt-4 animate-fadeIn">
            <RemindersView />
          </main>
        ) : (
          <main className="w-full mt-2 lg:mt-4 animate-fadeIn">
            <CommitmentsView />
          </main>
        )}
      </div>

      {/* Shared Modals & Overlays */}
      <KeypadBottomSheet />
      <CategoryManagerModal />
      <UndoToast />
      {isReportsOpen && <ReportsAndAiModal onClose={() => setIsReportsOpen(false)} />}

      {/* Mobile Bottom Navigation (hidden on Desktop >= 1024px) */}
      <div className="lg:hidden">
        <BottomNav />
      </div>
    </div>
  );
};
