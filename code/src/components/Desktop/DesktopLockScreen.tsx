import React, { useState } from 'react';
import { getDesktopBridge } from '../../services/desktopBridge';
import { Lock, ShieldCheck } from 'lucide-react';

interface DesktopLockScreenProps {
  onUnlocked: () => void;
}

export const DesktopLockScreen: React.FC<DesktopLockScreenProps> = ({ onUnlocked }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.security.unlockWithPin(pin);
      if (res.ok) {
        setPin('');
        onUnlocked();
      } else {
        setError('PIN o frase maestra incorrecta.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-background flex items-center justify-center p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm bg-surface border border-surfaceBorder rounded-3xl p-6 shadow-2xl flex flex-col gap-4"
      >
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-base font-bold text-white">Focus Budget Desktop</h1>
          <p className="text-xs text-slate-400">
            Ingresá tu PIN o frase maestra para desbloquear tu sesión en Windows.
          </p>
        </div>

        <input
          type="password"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="PIN o frase maestra"
          autoFocus
          className="w-full bg-background border border-surfaceBorder rounded-xl px-4 py-3 text-sm text-white text-center tracking-widest focus:outline-none focus:border-indigo-500"
        />

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-2.5 text-center">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={busy || pin.trim().length < 4}
          className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl"
        >
          Desbloquear
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
          <span>Protegido con PBKDF2-SHA256 + Windows DPAPI</span>
        </div>
      </form>
    </div>
  );
};
