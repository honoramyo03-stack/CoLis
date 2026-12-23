import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ExternalLink, ImagePlus, QrCode, RefreshCw, Upload, X } from 'lucide-react';

interface QrScannerModalProps {
  onDetected: (trackingCode: string, method: 'qr' | 'barcode') => void;
  onClose: () => void;
  continuous?: boolean;
}

function extractTrackingCode(raw: string): string {
  const trimmed = raw.trim();
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const url = new URL(trimmed);
      const param = url.searchParams.get('track');
      if (param) return param.trim().toUpperCase();
    }
  } catch {
    // Fallback to raw code extraction
  }
  const pieceMatch = trimmed.match(/\b[0-9]{6}-[0-9]{4}(?:-[0-9]{1,2})?\b/);
  if (pieceMatch) return pieceMatch[0];
  const match = trimmed.match(/TC-[0-9]{4}-[A-Z0-9]{4,10}(?:-[0-9]{1,2})?/i);
  if (match) return match[0].toUpperCase();
  return trimmed.toUpperCase();
}

function playScanFeedback() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(60);
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 920;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    }
  } catch {
    // audio optional
  }
}

async function loadDrawableImage(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number) => void; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, sx, sy, sw, sh, dw, dh) => ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh),
        release: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image load failed'));
    el.src = objectUrl;
  });
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, sx, sy, sw, sh, dw, dh) => ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh),
    release: () => URL.revokeObjectURL(objectUrl),
  };
}

function boostContrast(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const boosted = lum < 128 ? Math.max(0, lum * 0.65) : Math.min(255, 255 - (255 - lum) * 0.65);
    out[i] = boosted;
    out[i + 1] = boosted;
    out[i + 2] = boosted;
    out[i + 3] = 255;
  }
  return out;
}

export function QrScannerModal({ onDetected, onClose, continuous = false }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraFileRef = useRef<HTMLInputElement | null>(null);
  const galleryFileRef = useRef<HTMLInputElement | null>(null);
  const onDetectedRef = useRef(onDetected);
  const detectedOnceRef = useRef(false);
  const cooldownMapRef = useRef<Map<string, number>>(new Map());
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [photoScanStatus, setPhotoScanStatus] = useState<string | null>(null);
  const [scanningPhoto, setScanningPhoto] = useState(false);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);
  const [manualInput, setManualInput] = useState('');
  const [scannedList, setScannedList] = useState<string[]>([]);

  const isInIframe = typeof window !== 'undefined' && (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const emitDetected = useCallback((code: string, method: 'qr' | 'barcode') => {
    if (!continuousRef.current) {
      if (detectedOnceRef.current) return;
      detectedOnceRef.current = true;
      playScanFeedback();
      onDetectedRef.current(code, method);
      return;
    }
    const now = Date.now();
    const last = cooldownMapRef.current.get(code) || 0;
    if (now - last < 2200) return;
    cooldownMapRef.current.set(code, now);
    playScanFeedback();
    setScannedList((prev) => (prev[0] === code ? prev : [code, ...prev.filter((c) => c !== code)].slice(0, 20)));
    onDetectedRef.current(code, method);
  }, []);

  const handleScanPhotoFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      setScanningPhoto(true);
      setPhotoScanStatus('Analyse du QR / code-barres en cours...');

      let source: Awaited<ReturnType<typeof loadDrawableImage>> | null = null;
      try {
        source = await loadDrawableImage(file);
        const canvas = canvasRef.current || document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setPhotoScanStatus("Canvas indisponible pour lire l'image.");
          return;
        }

        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (src: HTMLCanvasElement) => Promise<Array<{ rawValue: string; format: string }>>;
          };
        }).BarcodeDetector;
        const detector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
          : null;

        const regions = [
          { scaleCrop: 1.0, targets: [1400, 900, 600] },
          { scaleCrop: 0.65, targets: [1000, 700] },
          { scaleCrop: 0.42, targets: [800] },
        ];

        for (const region of regions) {
          const sw = Math.max(1, Math.round(source.width * region.scaleCrop));
          const sh = Math.max(1, Math.round(source.height * region.scaleCrop));
          const sx = Math.max(0, Math.round((source.width - sw) / 2));
          const sy = Math.max(0, Math.round((source.height - sh) / 2));

          for (const maxDim of region.targets) {
            const ratio = Math.min(1, maxDim / Math.max(sw, sh));
            canvas.width = Math.max(1, Math.round(sw * ratio));
            canvas.height = Math.max(1, Math.round(sh * ratio));
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            source.draw(ctx, sx, sy, sw, sh, canvas.width, canvas.height);

            if (detector) {
              try {
                const hits = await detector.detect(canvas);
                if (hits.length > 0 && hits[0].rawValue) {
                  const code = extractTrackingCode(hits[0].rawValue);
                  const method = hits[0].format === 'qr_code' ? 'qr' : 'barcode';
                  emitDetected(code, method);
                  return;
                }
              } catch {
                // Fall through to jsQR
              }
            }

            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const directQr = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (directQr?.data) {
              emitDetected(extractTrackingCode(directQr.data), 'qr');
              return;
            }

            const contrasted = boostContrast(imgData.data);
            const boostedQr = jsQR(contrasted, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (boostedQr?.data) {
              emitDetected(extractTrackingCode(boostedQr.data), 'qr');
              return;
            }
          }
        }

        setPhotoScanStatus(
          "Aucun QR code détecté sur la photo. Placez le QR bien au centre et net, ou saisissez le code manuellement."
        );
      } catch {
        setPhotoScanStatus("Impossible de lire l'image sélectionnée. Essayez une autre photo ou la saisie manuelle.");
      } finally {
        source?.release();
        setScanningPhoto(false);
      }
    },
    [emitDetected]
  );

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timerId = 0;
    let active = true;

    async function openCameraStream(): Promise<MediaStream> {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (firstErr) {
        const name = firstErr instanceof Error ? firstErr.name : '';
        if (name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'AbortError') {
          return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        throw firstErr;
      }
    }

    async function startCamera() {
      setCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          "Vidéo en direct indisponible dans cet aperçu. Utilisez le bouton Photo QR ci-dessous."
        );
        return;
      }
      try {
        stream = await openCameraStream();
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (src: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue: string; format: string }>>;
          };
        }).BarcodeDetector;

        const detector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
          : null;

        const scanLoop = async () => {
          if (!active || detectedOnceRef.current || !videoRef.current) return;
          const video = videoRef.current;

          if (video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) {
            if (detector) {
              try {
                const hits = await detector.detect(video);
                if (hits.length > 0 && hits[0].rawValue) {
                  const code = extractTrackingCode(hits[0].rawValue);
                  const method = hits[0].format === 'qr_code' ? 'qr' : 'barcode';
                  emitDetected(code, method);
                  if (!continuousRef.current) {
                    if (stream) stream.getTracks().forEach((t) => t.stop());
                    return;
                  }
                }
              } catch {
                // Fall through to jsQR
              }
            }

            if (canvasRef.current) {
              const canvas = canvasRef.current;
              const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
              canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
              canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const qr = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: 'attemptBoth',
                });
                if (qr?.data) {
                  emitDetected(extractTrackingCode(qr.data), 'qr');
                  if (!continuousRef.current) {
                    if (stream) stream.getTracks().forEach((t) => t.stop());
                    return;
                  }
                }
              }
            }
          }

          if (active && (!detectedOnceRef.current || continuousRef.current)) {
            timerId = window.setTimeout(() => {
              void scanLoop();
            }, 110);
          }
        };

        timerId = window.setTimeout(() => {
          void scanLoop();
        }, 150);
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            isInIframe
              ? "La vidéo en direct est bloquée dans l'aperçu intégré. Prenez directement une photo du QR code ci-dessous ou ouvrez l'application dans un onglet."
              : "Autorisation caméra refusée par le navigateur. Autorisez la caméra dans Chrome ou scannez par photo ci-dessous."
          );
        } else {
          setCameraError(
            "Caméra vidéo indisponible. Utilisez la capture photo QR ou saisissez le code ci-dessous."
          );
        }
      }
    }

    void startCamera();

    return () => {
      active = false;
      if (timerId) window.clearTimeout(timerId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraRetryKey, isInIframe, emitDetected]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    emitDetected(extractTrackingCode(manualInput), 'qr');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden border border-slate-200 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-emerald-700" />
            <h3 className="text-base font-bold text-slate-900">
              {continuous ? 'Scanner en rafale' : 'Scanner QR ou Code-barres'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Fermer le scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <input
            ref={cameraFileRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleScanPhotoFile(e)}
            className="sr-only"
          />
          <input
            ref={galleryFileRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleScanPhotoFile(e)}
            className="sr-only"
          />

          <div className="relative aspect-[4/3] bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center">
            {cameraError ? (
              <div className="p-4 text-center space-y-3 text-slate-100 max-w-xs">
                <QrCode className="w-9 h-9 mx-auto text-emerald-400" />
                <p className="text-xs leading-relaxed text-slate-200">{cameraError}</p>
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={scanningPhoto}
                    onClick={() => cameraFileRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl min-h-[42px]"
                  >
                    <Camera className="w-4 h-4" />
                    {scanningPhoto ? 'Analyse en cours...' : 'Prendre une photo QR'}
                  </button>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCameraRetryKey((k) => k + 1)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg min-h-[36px]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Réessayer vidéo
                    </button>
                    {isInIframe && typeof window !== 'undefined' && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-semibold text-white bg-slate-700 hover:bg-slate-600 rounded-lg min-h-[36px]"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Plein écran
                      </a>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-8 border-2 border-emerald-400/80 rounded-xl pointer-events-none" />
              </>
            )}
            <canvas ref={canvasRef} className="hidden" />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={scanningPhoto}
              onClick={() => cameraFileRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl min-h-[44px]"
            >
              <ImagePlus className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Photo caméra</span>
            </button>
            <button
              type="button"
              disabled={scanningPhoto}
              onClick={() => galleryFileRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl min-h-[44px]"
            >
              <Upload className="w-4 h-4 text-slate-600 shrink-0" />
              <span>Choisir image</span>
            </button>
          </div>

          {photoScanStatus && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {photoScanStatus}
            </p>
          )}

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Saisie rapide (ex. 261209-0001)"
              className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 min-h-[44px]"
            />
            <button
              type="submit"
              className="px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl min-h-[44px] whitespace-nowrap"
            >
              Valider
            </button>
          </form>

          {continuous && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Codes scannés en rafale</span>
                <span className="font-mono font-bold text-emerald-700">{scannedList.length}</span>
              </div>
              {scannedList.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {scannedList.map((code) => (
                    <span
                      key={code}
                      className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-mono text-[11px] font-semibold"
                    >
                      {code}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">Présentez chaque étiquette devant la caméra — bip + vibration à chaque lecture.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
