import React, { useCallback, useEffect, useState } from 'react';
import { getDesktopBridge } from '../../services/desktopBridge';
import { encodePairingQrString } from '../../services/syncCryptoService';
import {
  type DesktopLockState,
  type DesktopPrefs,
  type DesktopServerStatus,
  type PairedDeviceSummary,
  type PairingSessionInfo,
  type PendingDestructiveSync,
} from '../../types';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  Power,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';

export const DesktopSyncView: React.FC = () => {
  const bridge = getDesktopBridge();

  const [status, setStatus] = useState<DesktopServerStatus | null>(null);
  const [devices, setDevices] = useState<PairedDeviceSummary[]>([]);
  const [pairing, setPairing] = useState<PairingSessionInfo | null>(null);
  const [caWizard, setCaWizard] = useState<{
    url: string;
    qrDataUrl: string;
    caFingerprint: string;
    expiresAt: number;
  } | null>(null);
  const [pendingDestructive, setPendingDestructive] = useState<PendingDestructiveSync[]>([]);
  const [prefs, setPrefs] = useState<DesktopPrefs | null>(null);
  const [lockState, setLockState] = useState<DesktopLockState | null>(null);

  const [pinInput, setPinInput] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const refreshAll = useCallback(async () => {
    if (!bridge) return;
    const [s, d, p, dest, pr, ls] = await Promise.all([
      bridge.sync.getServerStatus(),
      bridge.sync.listDevices(),
      bridge.sync.getActivePairing(),
      bridge.sync.listPendingDestructive(),
      bridge.settings.getPrefs(),
      bridge.security.getLockState(),
    ]);
    setStatus(s);
    setDevices(d);
    setPairing(p);
    setPendingDestructive(dest);
    setPrefs(pr);
    setLockState(ls);
    if (!s.caWizardActive) setCaWizard(null);
  }, [bridge]);

  useEffect(() => {
    void refreshAll();
    if (!bridge) return;
    const unsub = bridge.sync.onStateChanged(() => {
      void refreshAll();
    });
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsub();
      clearInterval(tick);
    };
  }, [bridge, refreshAll]);

  if (!bridge) {
    return (
      <div className="max-w-2xl mx-auto p-6 text-center text-sm text-slate-400">
        Esta vista está disponible en Focus Budget Desktop para Windows.
      </div>
    );
  }

  const handleToggleServer = async () => {
    if (!status) return;
    await bridge.sync.setServerRunning(!status.running);
    await refreshAll();
  };

  const handleStartPairing = async () => {
    const info = await bridge.sync.startPairing();
    setPairing(info);
  };

  const handleConfirmSas = async (deviceId: string) => {
    await bridge.sync.confirmPairingSas(deviceId);
    await refreshAll();
  };

  const handleStartCaWizard = async () => {
    const res = await bridge.sync.startCaWizard();
    setCaWizard(res);
  };

  const handleCopyPairingCode = async () => {
    if (!pairing) return;
    const raw = encodePairingQrString(pairing.qrPayload);
    await bridge.security.copyEphemeral(raw);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 3000);
  };

  const handleUpdatePref = async (updates: Partial<DesktopPrefs>) => {
    const next = await bridge.settings.setPrefs(updates);
    setPrefs(next);
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinMsg(null);
    try {
      const ls = await bridge.security.setPin(pinInput);
      setLockState(ls);
      setPinInput('');
      setPinMsg('PIN guardado con PBKDF2-SHA256 + Windows DPAPI.');
    } catch (err: unknown) {
      setPinMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const pairingSecondsLeft = pairing
    ? Math.max(0, Math.ceil((pairing.expiresAt - nowMs) / 1000))
    : 0;

  return (
    <div className="w-full max-w-4xl mx-auto p-6 flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Wifi className="w-5 h-5 text-emerald-400" />
            <span>Sincronización LAN Segura (QR E2EE)</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            100% en tu Wi-Fi personal · TLS 1.3 con CA acotada + AES-256-GCM + Perfect Forward Secrecy
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleToggleServer()}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-colors ${
            status?.running
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
              : 'bg-surfaceElevated text-slate-300 border-surfaceBorder hover:text-white'
          }`}
        >
          <Power className="w-3.5 h-3.5" />
          <span>{status?.running ? 'Servidor LAN Activo' : 'Servidor LAN Pausado'}</span>
        </button>
      </div>

      {/* Destructive Sync Guard Alerts */}
      {pendingDestructive.map((req) => (
        <div
          key={req.requestId}
          className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex flex-col gap-3"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-rose-200">
                Protección anti-borrado masivo activada
              </h3>
              <p className="text-xs text-rose-200/90 mt-0.5">
                <strong>{req.deviceName}</strong> intentó eliminar{' '}
                <strong>{req.proposedDeletions}</strong> registros (
                {Math.round(req.deletionRatio * 100)}% de tu base local). Se guardó un backup
                cifrado automático. ¿Confirmás aplicar este cambio?
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void bridge.sync.approveDestructiveSync(req.requestId)}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
            >
              Sí, aplicar eliminaciones
            </button>
            <button
              type="button"
              onClick={() => void bridge.sync.rejectDestructiveSync(req.requestId)}
              className="px-4 py-2 rounded-xl bg-surfaceElevated text-slate-200 border border-surfaceBorder text-xs font-bold"
            >
              Rechazar y conservar datos
            </button>
          </div>
        </div>
      ))}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card 1: QR Pairing & 1st-Time CA Wizard */}
        <div className="bg-surface border border-surfaceBorder rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-indigo-400" />
              <span>Vincular iPhone</span>
            </h3>
            <button
              type="button"
              onClick={() => (caWizard ? void bridge.sync.stopCaWizard() : void handleStartCaWizard())}
              className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30"
            >
              {caWizard ? 'Cerrar asistente CA' : '1ª vez: Instalar CA en iPhone'}
            </button>
          </div>

          {/* 1-Time CA Installer Wizard */}
          {caWizard && (
            <div className="p-4 rounded-xl bg-background border border-emerald-500/35 flex flex-col items-center gap-3 text-center">
              <span className="text-xs font-bold text-emerald-300">
                Paso único (1 vez en la vida del iPhone)
              </span>
              <img
                src={caWizard.qrDataUrl}
                alt="QR Certificado CA Personal"
                className="w-56 h-56 rounded-2xl bg-white p-3"
                style={{ imageRendering: 'pixelated' }}
              />
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Escaneá con la <strong>Cámara de iOS</strong> para instalar tu CA personal acotada
                (<code>Name Constraints</code> solo red local). Verificá que el SHA-256 coincida:
              </p>
              <code className="text-[11px] font-mono text-indigo-300 bg-surface px-2.5 py-1.5 rounded-lg break-all border border-surfaceBorder select-all">
                {caWizard.url}
              </code>
              <code className="text-[10px] font-mono text-emerald-300 bg-surface p-2 rounded-lg break-all border border-surfaceBorder">
                {caWizard.caFingerprint}
              </code>
            </div>
          )}

          {/* Active Pairing Session */}
          {pairing ? (
            <div className="p-4 rounded-xl bg-background border border-indigo-500/40 flex flex-col items-center gap-3 text-center">
              {pairing.pendingDevice ? (
                <>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-300">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Confirmá el código de 6 dígitos en {pairing.pendingDevice.deviceName}</span>
                  </div>
                  <div className="py-3 px-6 rounded-2xl bg-surface border border-indigo-500/40 font-mono text-3xl font-extrabold tracking-[0.22em] text-white tabular-nums">
                    {pairing.pendingDevice.sasCode}
                  </div>
                  <p className="text-xs text-slate-400">
                    La sincronización permanece bloqueada hasta que verifiques que estos 6 dígitos
                    son idénticos en tu iPhone.
                  </p>
                  <div className="flex gap-2 w-full">
                    <button
                      type="button"
                      onClick={() => void handleConfirmSas(pairing.pendingDevice!.deviceId)}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl"
                    >
                      Sí, coincide · Activar
                    </button>
                    <button
                      type="button"
                      onClick={() => void bridge.sync.cancelPairing()}
                      className="px-4 py-2.5 bg-surfaceElevated text-slate-300 text-xs font-bold rounded-xl border border-surfaceBorder"
                    >
                      Rechazar
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between w-full text-xs">
                    <span className="font-bold text-indigo-300">
                      {pairingSecondsLeft > 0 ? 'QR compacto v3 (uso único)' : 'QR expirado'}
                    </span>
                    <span
                      className={`font-mono tabular-nums ${
                        pairingSecondsLeft > 0 ? 'text-amber-300' : 'text-rose-400 font-bold'
                      }`}
                    >
                      {pairingSecondsLeft > 0 ? `Expira en ${pairingSecondsLeft}s` : 'Vencido'}
                    </span>
                  </div>
                  <div className="relative">
                    <img
                      src={pairing.qrDataUrl}
                      alt="QR Vinculación Focus Budget"
                      className={`w-64 h-64 sm:w-72 sm:h-72 rounded-2xl bg-white p-3 transition-opacity ${
                        pairingSecondsLeft === 0 ? 'opacity-25' : 'opacity-100'
                      }`}
                      style={{ imageRendering: 'pixelated' }}
                    />
                    {pairingSecondsLeft === 0 && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <button
                          type="button"
                          onClick={() => void handleStartPairing()}
                          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg"
                        >
                          Generar nuevo QR (120s)
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Escanealo <strong>dentro de Focus Budget</strong> en tu celular (no con la cámara común):{' '}
                    <strong>Datos e IA → Wi-Fi Sync → Escanear QR</strong>.
                  </p>
                  <div className="flex gap-2 w-full">
                    {pairingSecondsLeft > 0 ? (
                      <button
                        type="button"
                        onClick={() => void handleCopyPairingCode()}
                        className="flex-1 py-2 bg-surfaceElevated hover:bg-surfaceHighlight text-slate-200 text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1.5"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'Copiado (se borra en 60s)' : 'Copiar código manual'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleStartPairing()}
                        className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Generar nuevo QR</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void bridge.sync.cancelPairing()}
                      className="px-3 py-2 bg-surfaceElevated text-slate-400 hover:text-white text-xs font-semibold rounded-xl border border-surfaceBorder"
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleStartPairing()}
              className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2"
            >
              <QrCode className="w-4 h-4" />
              <span>Generar QR para vincular teléfono (120s)</span>
            </button>
          )}

          {/* LAN Addresses & Fingerprint */}
          {status && (
            <div className="bg-background border border-surfaceBorder rounded-xl p-3 flex flex-col gap-1.5 text-[11px]">
              <span className="font-semibold text-slate-300">Direcciones HTTPS locales:</span>
              {status.urls.map((u) => (
                <code key={u} className="text-indigo-300 font-mono">
                  {u}
                </code>
              ))}
              <span className="font-semibold text-slate-400 mt-1">Fingerprint CA personal:</span>
              <code className="text-[10px] text-slate-400 font-mono break-all">
                {status.caFingerprint}
              </code>
            </div>
          )}
        </div>

        {/* Card 2: Paired Devices + Windows Security Preferences */}
        <div className="flex flex-col gap-5">
          <div className="bg-surface border border-surfaceBorder rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-400" />
              <span>Dispositivos vinculados ({devices.length})</span>
            </h3>

            {devices.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center bg-background rounded-xl border border-surfaceBorder">
                Todavía no vinculaste ningún teléfono. Generá un QR a la izquierda para empezar.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {devices.map((dev) => (
                  <div
                    key={dev.deviceId}
                    className="bg-background border border-surfaceBorder rounded-xl p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white flex items-center gap-2">
                        <span className="truncate">{dev.deviceName}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                            dev.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {dev.status === 'active' ? 'Activo' : 'Esperando SAS'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        SAS: <span className="font-mono">{dev.sasCode}</span> · Última sync:{' '}
                        {dev.lastSyncAt
                          ? new Date(dev.lastSyncAt).toLocaleString('es-AR')
                          : 'Aún no'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void bridge.sync.revokeDevice(dev.deviceId)}
                      title="Revocar acceso y borrar clave DPAPI"
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Windows Preferences & Optional PIN Lock */}
          <div className="bg-surface border border-surfaceBorder rounded-2xl p-5 flex flex-col gap-3.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-400" />
              <span>Seguridad y comportamiento en Windows</span>
            </h3>

            {prefs && (
              <div className="flex flex-col gap-2.5 text-xs text-slate-300">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Servidor LAN siempre escuchando al iniciar</span>
                  <input
                    type="checkbox"
                    checked={prefs.lanServerMode === 'always'}
                    onChange={(e) =>
                      void handleUpdatePref({
                        lanServerMode: e.target.checked ? 'always' : 'on_demand',
                      })
                    }
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Minimizar a la bandeja del sistema al cerrar</span>
                  <input
                    type="checkbox"
                    checked={prefs.minimizeToTray}
                    onChange={(e) => void handleUpdatePref({ minimizeToTray: e.target.checked })}
                  />
                </label>

                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Iniciar automáticamente con Windows</span>
                  <input
                    type="checkbox"
                    checked={prefs.startWithWindows}
                    onChange={(e) => void handleUpdatePref({ startWithWindows: e.target.checked })}
                  />
                </label>

                <label className="flex items-center justify-between gap-2">
                  <span>Auto-bloqueo por inactividad (minutos, 0 = off)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={prefs.autoLockMinutes}
                    onChange={(e) =>
                      void handleUpdatePref({
                        autoLockMinutes: Math.max(0, Math.min(120, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-16 bg-background border border-surfaceBorder rounded-lg px-2 py-1 text-right text-white font-mono"
                  />
                </label>
              </div>
            )}

            <form
              onSubmit={handleSavePin}
              className="pt-3 border-t border-surfaceBorder flex flex-col gap-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    {lockState?.hasPin ? 'Cambiar PIN de bloqueo' : 'Activar PIN / Frase maestra'}
                  </span>
                </span>
                {lockState?.hasPin && (
                  <button
                    type="button"
                    onClick={() => void bridge.security.lockNow()}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold"
                  >
                    Bloquear ahora
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Nuevo PIN o frase (mín. 4 caracteres)"
                  className="flex-1 bg-background border border-surfaceBorder rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={pinInput.trim().length < 4}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl"
                >
                  Guardar
                </button>
              </div>
              {pinMsg && (
                <div className="text-[11px] text-emerald-300 flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  <span>{pinMsg}</span>
                </div>
              )}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
