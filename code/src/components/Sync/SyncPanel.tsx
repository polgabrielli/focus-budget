import React, { useCallback, useEffect, useState } from 'react';
import { useBudget } from '../../context/BudgetContext';
import {
  completeQrPairing,
  listPairedDesktopPeers,
  removePairedDesktopPeer,
  syncWithDesktopPeer,
} from '../../services/lanSyncClient';
import { type SyncPeerRecord } from '../../types';
import { QrScanner } from './QrScanner';
import {
  CheckCircle2,
  Laptop,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wifi,
  AlertTriangle,
} from 'lucide-react';

function formatSyncTime(iso: string | null): string {
  if (!iso) return 'Sin sincronizar aún';
  try {
    return new Date(iso).toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const SyncPanel: React.FC = () => {
  const { refreshData } = useBudget();

  const [peers, setPeers] = useState<SyncPeerRecord[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'info' | 'success' | 'error' | 'warning';
    text: string;
    actionUrl?: string;
    actionLabel?: string;
  } | null>(null);
  const [pendingSas, setPendingSas] = useState<{
    sasCode: string;
    desktopName: string;
    desktopId: string;
  } | null>(null);

  const loadPeers = useCallback(async () => {
    const items = await listPairedDesktopPeers();
    setPeers(items);
  }, []);

  useEffect(() => {
    void loadPeers();
  }, [loadPeers]);

  const handleQrScanned = useCallback(
    async (rawQr: string) => {
      setIsScanning(false);
      const trimmed = rawQr.trim();

      // Helpful guard if the user scanned the 1st-time CA installer QR instead of the pairing QR
      if (
        /^http:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|127\.0\.0\.1|[a-z0-9-]+\.local)(:\d+)?\/setup\/[A-Za-z0-9_-]+$/i.test(
          trimmed
        )
      ) {
        setStatusMessage({
          tone: 'warning',
          text: 'Escaneaste el QR del Certificado CA (paso único de 1ª vez). Abrilo para instalar el certificado en tu teléfono y luego generá el "QR para vincular teléfono" en tu PC.',
          actionUrl: trimmed,
          actionLabel: 'Abrir instalador del Certificado CA',
        });
        return;
      }

      setIsBusy(true);
      setStatusMessage({
        tone: 'info',
        text: 'Realizando intercambio ECDH P-256 seguro con tu PC...',
      });

      try {
        const result = await completeQrPairing(trimmed);
        await loadPeers();
        setPendingSas({
          sasCode: result.sasCode,
          desktopName: result.desktopName,
          desktopId: result.peer.deviceId,
        });
        setStatusMessage({
          tone: 'success',
          text: `Solicitud enviada a ${result.desktopName}. Confirmá que el código de 6 dígitos coincida en tu PC Windows.`,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusMessage({ tone: 'error', text: msg });
      } finally {
        setIsBusy(false);
      }
    },
    [loadPeers]
  );

  const handleSyncPeer = async (peer: SyncPeerRecord, fullResync = false) => {
    setIsBusy(true);
    setStatusMessage({
      tone: 'info',
      text: `Sincronizando con ${peer.deviceName} (PFS AES-256-GCM)...`,
    });

    try {
      const res = await syncWithDesktopPeer(peer.deviceId, { fullResync });
      await refreshData();
      await loadPeers();
      setPendingSas(null);

      const { added, updated, deleted } = res.appliedStats;
      if (res.desktopStatus === 'pending_destructive_approval') {
        setStatusMessage({
          tone: 'warning',
          text: 'Tus datos llegaron a la PC, pero requieren confirmación manual en Windows (protección anti-borrado masivo).',
        });
      } else {
        setStatusMessage({
          tone: 'success',
          text: `Sincronizado con ${peer.deviceName}: +${added} nuevos, ${updated} actualizados, ${deleted} eliminados.`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage({ tone: 'error', text: msg });
    } finally {
      setIsBusy(false);
    }
  };

  const handleUnpair = async (deviceId: string) => {
    await removePairedDesktopPeer(deviceId);
    await loadPeers();
    if (pendingSas?.desktopId === deviceId) setPendingSas(null);
    setStatusMessage({
      tone: 'info',
      text: 'PC desvinculada de este dispositivo. Las claves locales fueron borradas.',
    });
  };

  return (
    <div className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3.5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wifi className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-bold text-white">
            Sincronización Segura Wi-Fi (QR E2EE)
          </span>
        </div>
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
          Sin nube
        </span>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        Vinculá tu iPhone con <strong>Focus Budget Desktop</strong> en Windows usando tu Wi-Fi
        local. Doble cifrado TLS 1.3 + AES-256-GCM con clave efímera por sesión.
      </p>

      {/* Pending SAS Visual Verification Banner */}
      {pendingSas && (
        <div className="p-3 rounded-xl bg-indigo-500/15 border border-indigo-400/40 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-200">
            <ShieldCheck className="w-4 h-4 text-indigo-300" />
            <span>Verificá este código en {pendingSas.desktopName}</span>
          </div>
          <div className="text-center py-2 px-3 rounded-xl bg-background border border-indigo-500/30 font-mono text-2xl font-extrabold tracking-[0.22em] text-white tabular-nums">
            {pendingSas.sasCode}
          </div>
          <p className="text-[11px] text-indigo-200/90 leading-relaxed">
            Aprobá este código en tu PC Windows y luego tocá <strong>Sincronizar ahora</strong>.
          </p>
        </div>
      )}

      {/* Paired Desktops */}
      {peers.length > 0 && !isScanning && (
        <div className="flex flex-col gap-2">
          {peers.map((peer) => (
            <div
              key={peer.deviceId}
              className="bg-background border border-surfaceBorder rounded-xl p-3 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-300 flex items-center justify-center shrink-0">
                    <Laptop className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{peer.deviceName}</div>
                    <div className="text-[11px] text-slate-400">
                      Última sync: {formatSyncTime(peer.lastSyncAt)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleUnpair(peer.deviceId)}
                  disabled={isBusy}
                  title="Desvincular PC"
                  aria-label={`Desvincular ${peer.deviceName}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleSyncPeer(peer, false)}
                  disabled={isBusy}
                  className="col-span-2 py-2.5 px-3 min-h-[40px] bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 active-press"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                  <span>Sincronizar ahora</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSyncPeer(peer, true)}
                  disabled={isBusy}
                  title="Reenviar historial completo y reconciliar"
                  className="py-2.5 px-2 min-h-[40px] bg-surfaceElevated hover:bg-surfaceHighlight disabled:opacity-50 text-slate-300 text-[11px] font-semibold rounded-xl border border-surfaceBorder active-press"
                >
                  Completa
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* QR Scanner or Trigger Button */}
      {isScanning ? (
        <QrScanner onScan={handleQrScanned} onCancel={() => setIsScanning(false)} />
      ) : (
        <button
          type="button"
          onClick={() => {
            setStatusMessage(null);
            setIsScanning(true);
          }}
          disabled={isBusy}
          className="w-full py-2.5 px-3 min-h-[42px] bg-surfaceHighlight hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl border border-surfaceBorder flex items-center justify-center gap-2 active-press transition-colors"
        >
          <QrCode className="w-4 h-4 text-indigo-400" />
          <span>{peers.length > 0 ? 'Vincular otra PC con QR' : 'Escanear QR de mi PC'}</span>
        </button>
      )}

      {statusMessage && (
        <div
          role="status"
          className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
            statusMessage.tone === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : statusMessage.tone === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : statusMessage.tone === 'warning'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              : 'bg-background border-surfaceBorder text-slate-200'
          }`}
        >
          {statusMessage.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          ) : statusMessage.tone === 'error' || statusMessage.tone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : null}
          <div className="flex flex-col gap-2 min-w-0">
            <span className="leading-relaxed">{statusMessage.text}</span>
            {statusMessage.actionUrl && (
              <a
                href={statusMessage.actionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center py-2 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-bold text-xs"
              >
                {statusMessage.actionLabel || 'Abrir enlace'}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
