import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';
import { Camera, CameraOff, ClipboardPaste, ImagePlus, ShieldCheck, X } from 'lucide-react';

interface QrScannerProps {
  onScan: (rawText: string) => void;
  onCancel: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

const zxingReader = new QRCodeReader();
const zxingHints = new Map<DecodeHintType, unknown>([
  [DecodeHintType.TRY_HARDER, true],
]);

async function createNativeQrDetector(): Promise<BarcodeDetectorLike | null> {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!ctor) return null;
  try {
    if (typeof ctor.getSupportedFormats === 'function') {
      const formats = await ctor.getSupportedFormats();
      if (!formats.includes('qr_code')) return null;
    }
    return new ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

/**
 * Extracts grayscale luminance for ZXing's RGBLuminanceSource (1 byte/pixel).
 */
function rgbaToLuminance(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const len = width * height;
  const lum = new Uint8ClampedArray(len);
  for (let i = 0, p = 0; i < len; i += 1, p += 4) {
    lum[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return lum;
}

/**
 * Decodes an RGBA buffer using Google ZXing (HybridBinarizer + optional GlobalHistogramBinarizer)
 * followed by jsQR as a secondary fallback. ZXing's HybridBinarizer handles LCD glare,
 * uneven monitor backlighting, perspective tilt, and moiré vastly better than jsQR alone.
 */
function decodeImageDataMultiEngine(
  imageData: ImageData,
  tryGlobalBinarizer: boolean
): string | null {
  const { data, width, height } = imageData;

  // 1. ZXing HybridBinarizer (adaptive local thresholding — best for backlit screens)
  const lum = rgbaToLuminance(data, width, height);
  try {
    const source = new RGBLuminanceSource(lum, width, height);
    const hybridResult = zxingReader.decode(new BinaryBitmap(new HybridBinarizer(source)), zxingHints);
    const txt = hybridResult?.getText();
    if (txt) return txt;
  } catch {
    // Not found in HybridBinarizer
  }

  // 2. ZXing GlobalHistogramBinarizer (great for high-glare or slightly blurred photos)
  if (tryGlobalBinarizer) {
    try {
      const source = new RGBLuminanceSource(lum, width, height);
      const globalResult = zxingReader.decode(
        new BinaryBitmap(new GlobalHistogramBinarizer(source)),
        zxingHints
      );
      const txt = globalResult?.getText();
      if (txt) return txt;
    } catch {
      // Not found in GlobalHistogramBinarizer
    }
  }

  // 3. jsQR fallback
  try {
    const decoded = jsQR(data, width, height, {
      inversionAttempts: 'attemptBoth',
    });
    if (decoded?.data) return decoded.data;
  } catch {
    // Ignore jsQR errors
  }

  return null;
}

function decodeCanvasRegion(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number,
  canvas: HTMLCanvasElement,
  tryGlobalBinarizer: boolean
): string | null {
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  return decodeImageDataMultiEngine(imageData, tryGlobalBinarizer);
}

/**
 * Decodes a static photo taken with the phone's native camera.
 * Downscales smoothly across multiple resolutions (including smaller 440px/320px passes
 * that naturally average out LCD monitor subpixel moiré patterns!) without slicing QR edges.
 */
async function decodeStaticImage(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement
): Promise<string | null> {
  const detector = await createNativeQrDetector();
  if (detector) {
    try {
      const codes = await Promise.race<DetectedBarcode[]>([
        detector.detect(img),
        new Promise<DetectedBarcode[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 800)),
      ]);
      const hit = codes.find((c) => Boolean(c.rawValue))?.rawValue;
      if (hit) return hit;
    } catch {
      // Fallback to ZXing + jsQR
    }
  }

  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return null;

  // 1. Full image across multiple resolutions (smaller scales eliminate LCD moiré!)
  const maxSides = [960, 640, 440, 320];
  for (const maxSide of maxSides) {
    const scale = Math.min(1, maxSide / Math.max(nw, nh));
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));
    const full = decodeCanvasRegion(img, 0, 0, nw, nh, tw, th, canvas, true);
    if (full) return full;
  }

  // 2. Centered square crop (full min-side, preserving white quiet zone)
  const fullSquare = Math.min(nw, nh);
  const fsx = Math.round((nw - fullSquare) / 2);
  const fsy = Math.round((nh - fullSquare) / 2);
  for (const target of [640, 440]) {
    const t = Math.min(fullSquare, target);
    const hit = decodeCanvasRegion(img, fsx, fsy, fullSquare, fullSquare, t, t, canvas, true);
    if (hit) return hit;
  }

  return null;
}

export const QrScanner: React.FC<QrScannerProps> = ({ onScan, onCancel }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scannedRef = useRef(false);
  const onScanRef = useRef(onScan);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanHint, setScanHint] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [scanDebug, setScanDebug] = useState<string>('');
  const [showManual, setShowManual] = useState(false);
  const [manualText, setManualText] = useState('');
  const [isDecodingPhoto, setIsDecodingPhoto] = useState(false);

  // Keep latest callback without restarting the camera stream on parent re-renders
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let active = true;
    let frameTimer: ReturnType<typeof setTimeout> | null = null;
    let passCounter = 0;
    let nativeDetector: BarcodeDetectorLike | null = null;
    scannedRef.current = false;

    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };

    const emitDecoded = (raw: string) => {
      if (scannedRef.current) return;
      scannedRef.current = true;
      stopStream();
      onScanRef.current(raw);
    };

    const scanFrame = async () => {
      if (!active || scannedRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (
        video &&
        canvas &&
        video.readyState >= video.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;

        // 1. Hardware-accelerated BarcodeDetector when available (guarded by 400ms timeout)
        if (nativeDetector) {
          try {
            const detectorRef = nativeDetector;
            const barcodes = await Promise.race<DetectedBarcode[]>([
              detectorRef.detect(video),
              new Promise<DetectedBarcode[]>((_, reject) =>
                setTimeout(() => reject(new Error('timeout')), 400)
              ),
            ]);
            const hit = barcodes.find((b) => Boolean(b.rawValue))?.rawValue;
            if (hit && active) {
              emitDecoded(hit);
              return;
            }
          } catch {
            nativeDetector = null;
          }
        }

        // 2. Multi-pass ZXing (Hybrid + Global) + jsQR:
        //    Pass 0: Full centered square at max 640px (matches preview without clipping quiet zone)
        //    Pass 1: Full camera frame at max 800px (handles off-center framing)
        //    Pass 2: Full centered square at max 420px (anti-moiré smooth downscale + GlobalBinarizer)
        try {
          const pass = passCounter % 3;
          passCounter += 1;

          if (passCounter === 1 || passCounter % 6 === 0) {
            setScanDebug(
              `v3 · ${vw}×${vh} · ${passCounter}f · ${nativeDetector ? 'Nativo+ZXing' : 'ZXing+jsQR'}`
            );
          }

          let decoded: string | null = null;
          if (pass === 0 || pass === 2) {
            const cropSize = Math.min(vw, vh);
            const sx = Math.round((vw - cropSize) / 2);
            const sy = Math.round((vh - cropSize) / 2);
            const target = Math.min(cropSize, pass === 0 ? 640 : 420);
            decoded = decodeCanvasRegion(
              video,
              sx,
              sy,
              cropSize,
              cropSize,
              target,
              target,
              canvas,
              pass === 2
            );
          } else {
            const scale = Math.min(1, 800 / Math.max(vw, vh));
            const tw = Math.max(1, Math.round(vw * scale));
            const th = Math.max(1, Math.round(vh * scale));
            decoded = decodeCanvasRegion(video, 0, 0, vw, vh, tw, th, canvas, false);
          }

          if (decoded && active) {
            emitDecoded(decoded);
            return;
          }
        } catch (err: unknown) {
          if (passCounter === 1) {
            const msg = err instanceof Error ? err.message : String(err);
            setScanDebug(`Error frame: ${msg}`);
          }
        }
      }

      if (active && !scannedRef.current) {
        frameTimer = setTimeout(() => {
          void scanFrame();
        }, 120);
      }
    };

    const startCamera = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError('La cámara no está disponible en este navegador. Usá el pegado manual o sacá una foto.');
        setShowManual(true);
        return;
      }

      nativeDetector = await createNativeQrDetector();

      const constraintCandidates: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: { facingMode: 'environment' },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      for (const constraints of constraintCandidates) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch {
          // Try next relaxed constraint
        }
      }

      if (!stream) {
        if (!active) return;
        setCameraError(
          'No se pudo acceder a la cámara. Permití el acceso en tu navegador, sacá una foto o pegá el código manualmente.'
        );
        setShowManual(true);
        return;
      }

      if (!active) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      try {
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
          await videoTrack.applyConstraints({
            advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
          });
        }
      } catch {
        // Unsupported on iOS Safari; safe to ignore
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.muted = true;
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.srcObject = stream;
        try {
          await videoRef.current.play();
        } catch {
          // Some mobile browsers auto-start via playsInline + autoPlay
        }
        if (active) {
          setCameraReady(true);
          void scanFrame();
        }
      }
    };

    if (!showManual) {
      setCameraReady(false);
      void startCamera();
    } else {
      stopStream();
    }

    return () => {
      active = false;
      if (frameTimer) clearTimeout(frameTimer);
      stopStream();
    };
  }, [showManual]);

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsDecodingPhoto(true);
    setScanHint(null);

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
        el.src = objectUrl;
      });

      const canvas = canvasRef.current || document.createElement('canvas');
      const decoded = await decodeStaticImage(img, canvas);
      if (decoded) {
        scannedRef.current = true;
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        onScanRef.current(decoded);
      } else {
        setScanHint(
          'No se detectó un código QR en la foto. Probá bajar un poco el brillo de la pantalla o alejar unos 25 cm el celular.'
        );
      }
    } catch {
      setScanHint('No se pudo procesar la foto. Probá nuevamente o pegá el código manualmente.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setIsDecodingPhoto(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualText.trim();
    if (!cleaned) return;
    onScanRef.current(cleaned);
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

      {/* Hidden canvas used for both live frame decoding and photo decoding */}
      <canvas ref={canvasRef} className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handlePhotoSelected(e)}
        className="hidden"
      />

      {!showManual && (
        <div className="relative rounded-xl overflow-hidden bg-black aspect-square max-h-[280px] w-full flex items-center justify-center border border-surfaceBorder">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <div className="pointer-events-none absolute inset-6 border-2 border-indigo-400/85 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] flex items-center justify-center">
            {cameraReady && (
              <div className="w-4/5 h-0.5 bg-indigo-400/80 rounded-full animate-pulse shadow-[0_0_8px_rgba(129,140,248,0.9)]" />
            )}
          </div>
          {!cameraReady && !cameraError && (
            <span className="absolute text-xs text-slate-300 bg-black/75 px-3 py-1.5 rounded-lg">
              Iniciando cámara...
            </span>
          )}
          {cameraReady && (
            <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-medium text-slate-200 bg-black/75 px-2.5 py-1 rounded-full whitespace-nowrap font-mono">
              {scanDebug || 'Enfocá el QR entero con su borde blanco'}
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

      {scanHint && (
        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          {scanHint}
        </div>
      )}

      {showManual ? (
        <form onSubmit={handleManualSubmit} className="flex flex-col gap-2">
          <label className="text-xs text-slate-300 font-medium">
            Pegá el código copiado desde Windows:
          </label>
          <textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            rows={3}
            placeholder="FB3:[...] o focusbudget://pair?d=..."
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
                setScanHint(null);
                setShowManual(false);
              }}
              className="px-3 py-2.5 bg-surfaceElevated text-slate-300 text-xs font-semibold rounded-xl border border-surfaceBorder"
            >
              Usar cámara
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={isDecodingPhoto}
            onClick={() => fileInputRef.current?.click()}
            className="py-2 px-2.5 bg-indigo-600/20 hover:bg-indigo-600/30 disabled:opacity-50 text-indigo-200 text-xs font-semibold rounded-xl border border-indigo-500/40 flex items-center justify-center gap-1.5 active-press"
            title="Usar la cámara nativa con autoenfoque si el escaneo en vivo tarda"
          >
            <ImagePlus className="w-3.5 h-3.5 shrink-0" />
            <span>{isDecodingPhoto ? 'Leyendo foto...' : 'Sacar foto al QR'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowManual(true)}
            className="py-2 px-2.5 bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1.5 active-press"
          >
            <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
            <span>Pegar código</span>
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>La clave criptográfica se transfiere solo por el QR (nunca por internet).</span>
      </div>
    </div>
  );
};
