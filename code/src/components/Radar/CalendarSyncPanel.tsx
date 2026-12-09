import React, { useCallback, useEffect, useState } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { getDesktopBridge, runDesktopCalendarSync } from '../../services/desktopBridge';
import { type GoogleCalendarStatus } from '../../types';
import {
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  Link2,
  Link2Off,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';

export const CalendarSyncPanel: React.FC = () => {
  const bridge = getDesktopBridge();
  const { notificationSettings, refreshData } = useBudget();

  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(
    null
  );

  const loadStatus = useCallback(async () => {
    if (!bridge) return;
    const s = await bridge.calendar.getStatus();
    setStatus(s);
  }, [bridge]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Mobile / Web PWA view
  if (!bridge) {
    return (
      <div className="bg-surface border border-surfaceBorder rounded-2xl p-3.5 flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
          <CalendarCheck2 className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-slate-100">
            Sincronización Google Calendar vía PC Desktop
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
            Al sincronizar tu iPhone con <strong>Focus Budget Desktop</strong> en Windows, tus
            vencimientos se actualizan automáticamente en tu calendario{' '}
            <em>&ldquo;Focus Budget · Vencimientos&rdquo;</em> sin enviar montos ni notas.
          </p>
        </div>
      </div>
    );
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBusy(true);
    setFeedback(null);
    try {
      const updated = await bridge.calendar.saveClientConfig(clientId, clientSecret);
      setStatus(updated);
      setShowSetup(false);
      setClientSecret('');
      setFeedback({
        tone: 'success',
        text: 'Credenciales OAuth guardadas cifradas en Windows DPAPI. Ahora podés conectar tu cuenta.',
      });
    } catch (err: unknown) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleConnect = async () => {
    setIsBusy(true);
    setFeedback({
      tone: 'info',
      text: 'Se abrió tu navegador para autorizar acceso únicamente al calendario de Focus Budget...',
    });
    try {
      const updated = await bridge.calendar.connectGoogle();
      setStatus(updated);
      const syncRes = await runDesktopCalendarSync(notificationSettings.leadDays);
      await refreshData();
      await loadStatus();
      setFeedback({
        tone: 'success',
        text: `¡Conectado! Sincronizados: ${syncRes.pushedCount} enviados, ${syncRes.pulledCount} recibidos.`,
      });
    } catch (err: unknown) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setIsBusy(true);
    setFeedback({ tone: 'info', text: 'Sincronizando vencimientos con Google Calendar...' });
    try {
      const res = await runDesktopCalendarSync(notificationSettings.leadDays);
      await refreshData();
      await loadStatus();
      setFeedback({
        tone: 'success',
        text: `Calendario al día: ${res.pushedCount} enviados, ${res.pulledCount} cambios importados, ${res.deletedCount} eliminados.`,
      });
    } catch (err: unknown) {
      setFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    try {
      const updated = await bridge.calendar.disconnectGoogle();
      setStatus(updated);
      setFeedback({
        tone: 'info',
        text: 'Google Calendar desconectado y tokens eliminados de Windows DPAPI.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleCommitments = async () => {
    if (!status) return;
    const updated = await bridge.calendar.setIncludeCommitments(!status.includeCommitments);
    setStatus(updated);
  };

  return (
    <div className="bg-surface border border-surfaceBorder rounded-2xl p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              status?.connected
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-indigo-500/15 text-indigo-400'
            }`}
          >
            <CalendarCheck2 className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-100">
              Google Calendar (Bidireccional)
            </div>
            <div className="text-[11px] text-slate-400">
              {status?.connected
                ? `Conectado a "${status.calendarName}"`
                : 'Solo títulos y fechas · Sin montos ni notas'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowSetup((v) => !v)}
          className="p-2 rounded-xl bg-surfaceElevated hover:bg-surfaceHighlight border border-surfaceBorder text-slate-300"
          title="Configurar Client ID personal de Google"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-2.5 py-1.5">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>
          Privacidad estricta: permiso mínimo <code>calendar.app.created</code> y nunca se envían
          montos ni notas.
        </span>
      </div>

      {(showSetup || (status && !status.configured)) && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-background border border-surfaceBorder rounded-xl p-3 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white">
              Client ID personal (Google Cloud · Gratuito)
            </span>
            <button
              type="button"
              onClick={() =>
                void bridge.settings.openExternalSafe('https://console.cloud.google.com/apis/credentials')
              }
              className="text-[11px] text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
            >
              <span>Abrir Console</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          <ol className="text-[11px] text-slate-400 list-decimal pl-4 space-y-1">
            <li>Creá un proyecto en Google Cloud y habilitá <strong>Google Calendar API</strong>.</li>
            <li>En <em>Credenciales</em> creá un <strong>ID de cliente OAuth → App de escritorio</strong>.</li>
            <li>Pegá tu Client ID (y Client Secret si Google lo muestra) abajo: se guardan cifrados en Windows DPAPI.</li>
          </ol>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="123456-xxxx.apps.googleusercontent.com"
            required
            className="w-full bg-surfaceElevated border border-surfaceBorder rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
          />
          <input
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder="Client Secret (opcional / recomendado si Google lo exige)"
            className="w-full bg-surfaceElevated border border-surfaceBorder rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={isBusy}
            className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl"
          >
            Guardar credenciales en Windows DPAPI
          </button>
        </form>
      )}

      {status?.configured && !status.connected && (
        <button
          type="button"
          onClick={() => void handleConnect()}
          disabled={isBusy}
          className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 active-press"
        >
          <Link2 className="w-4 h-4" />
          <span>Conectar con Google Calendar</span>
        </button>
      )}

      {status?.connected && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Última sync:{' '}
              {status.lastSyncedAt
                ? new Date(status.lastSyncedAt).toLocaleString('es-AR')
                : 'Pendiente'}
            </span>
            <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={status.includeCommitments}
                onChange={() => void handleToggleCommitments()}
                className="rounded border-surfaceBorder bg-background"
              />
              <span>Incluir deudas con fecha</span>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              disabled={isBusy}
              className="col-span-2 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 active-press"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
              <span>Sincronizar Calendario ahora</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              disabled={isBusy}
              className="py-2.5 px-2 bg-surfaceElevated hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1"
            >
              <Link2Off className="w-3.5 h-3.5" />
              <span>Salir</span>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
            feedback.tone === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : feedback.tone === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-background border-surfaceBorder text-slate-300'
          }`}
        >
          {feedback.tone === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
};
