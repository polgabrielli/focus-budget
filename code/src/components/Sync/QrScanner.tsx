import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, ClipboardPaste, ShieldCheck, X } from 'lucide-react';

interface QrScannerProps {
  onScan: (rawText: string) => void;
  onCancel: () => void;
}

export const QrScanner: React.FC<QrScannerProps> = ({ onScan, onCancel }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scannedRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [manualText, setManualText] = useState('');

  useEffect(() => {
    let active = true;
    let frameTimer: ReturnType<typeof setTimeout> | null = null;

    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };

    const scanFrame = () => {
      if (!active || scannedRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (width > 0 && height > 0) {
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, width, height);
            const imageData = ctx.getImageData(0, 0, width, height);
            const decoded = jsQR(imageData.data, width, height, {
              inversionAttempts: 'dontInvert',
            });
            if (decoded?.data) {
              scannedRef.current = true;
              stopStream();
              onScan(decoded.data);
              return;
            }
          }
        }
      }
      frameTimer = setTimeout(scanFrame, 180);
    };

    const startCamera = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError('La cámara no está disponible en este navegador. Usá el pegado manual.');
        setShowManual(true);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraReady(true);
          scanFrame();
        }
      } catch {
        if (!active) return;
        setCameraError(
          'No se pudo acceder a la cámara. Permití el acceso en Safari o pegá el código manualmente.'
        );
        setShowManual(true);
      }
    };

    if (!showManual) {
      void startCamera();
    } else {
      stopStream();
    }

    return () => {
      active = false;
      if (frameTimer) clearTimeout(frameTimer);
      stopStream();
    };
  }, [onScan, showManual]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualText.trim();
    if (!cleaned) return;
    onScan(cleaned);
  };

  return (
    <div className="bg-background border border-surfaceBorder rounded-2xl p-3.5 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Camera className="w-4 h-4 text-indigo-400" />
          <span className="text-xs font-bold text-white">Escanear QR en tu PC Windows</span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cerrar escáner"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-surfaceElevated"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {!showManual && (
        <div className="relative rounded-xl overflow-hidden bg-black aspect-square max-h-[260px] w-full flex items-center justify-center border border-surfaceBorder">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <canvas ref={canvasRef} className="hidden" />
          <div className="pointer-events-none absolute inset-6 border-2 border-indigo-400/80 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
          {!cameraReady && !cameraError && (
            <span className="absolute text-xs text-slate-300 bg-black/70 px-3 py-1.5 rounded-lg">
              Iniciando cámara...
            </span>
          )}
        </div>
      )}

      {cameraError && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          <CameraOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <span>{cameraError}</span>
        </div>
      )}

      {showManual ? (
        <form onSubmit={handleManualSubmit} className="flex flex-col gap-2">
          <label className="text-xs text-slate-300 font-medium">
            Pegá el código de vinculación (`focusbudget://pair?...`):
          </label>
          <textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            rows={3}
            placeholder="focusbudget://pair?d=..."
            className="w-full bg-surfaceElevated border border-surfaceBorder rounded-xl p-2.5 text-xs text-white font-mono focus:outline-none focus:border-indigo-500"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl"
            >
              Vincular
            </button>
            <button
              type="button"
              onClick={() => {
                setCameraError(null);
                setShowManual(false);
              }}
              className="px-3 py-2.5 bg-surfaceElevated text-slate-300 text-xs font-semibold rounded-xl border border-surfaceBorder"
            >
              Usar cámara
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setShowManual(true)}
          className="w-full py-2 px-3 bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1.5"
        >
          <ClipboardPaste className="w-3.5 h-3.5" />
          <span>Pegar código manualmente</span>
        </button>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>La clave criptográfica se transfiere solo por el QR (nunca por internet).</span>
      </div>
    </div>
  );
};
