import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImagePlus, QrCode, RefreshCw, X } from 'lucide-react';

interface QrScannerModalProps {
  onDetected: (trackingCode: string, method: 'qr' | 'barcode') => void;
  onClose: () => void;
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
  const dailyMatch = trimmed.match(/\b[0-9]{6}-[0-9]{4}\b/);
  if (dailyMatch) return dailyMatch[0];
  const match = trimmed.match(/TC-[0-9]{4}-[A-Z0-9]{4,10}/i);
  if (match) return match[0].toUpperCase();
  return trimmed.toUpperCase();
}

export function QrScannerModal({ onDetected, onClose }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [photoScanStatus, setPhotoScanStatus] = useState<string | null>(null);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);
  const [manualInput, setManualInput] = useState('');

  const handleScanPhotoFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setPhotoScanStatus('Analyse du QR / code-barres en cours...');

      try {
        const bitmap = await createImageBitmap(file);
        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (src: ImageBitmap | HTMLCanvasElement) => Promise<Array<{ rawValue: string; format: string }>>;
          };
        }).BarcodeDetector;

        if (BarcodeDetectorCtor) {
          try {
            const detector = new BarcodeDetectorCtor({
              formats: ['qr_code', 'code_128', 'code_39', 'ean_13'],
            });
            const hits = await detector.detect(bitmap);
            if (hits.length > 0 && hits[0].rawValue) {
              const code = extractTrackingCode(hits[0].rawValue);
              const method = hits[0].format === 'qr_code' ? 'qr' : 'barcode';
              bitmap.close();
              onDetected(code, method);
              return;
            }
          } catch {
            // Fall through to jsQR canvas scan
          }
        }

        const canvas = canvasRef.current || document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const scales = [1200, 800, 500];
          for (const maxDim of scales) {
            const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
            canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const qr = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (qr?.data) {
              bitmap.close();
              onDetected(extractTrackingCode(qr.data), 'qr');
              return;
            }
          }
        }
        bitmap.close();
        setPhotoScanStatus("Aucun QR code détecté sur la photo. Rapprochez-vous ou saisissez le code manuellement.");
      } catch {
        setPhotoScanStatus("Impossible de lire l'image sélectionnée.");
      }
    },
    [onDetected]
  );

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    async function openCameraStream(): Promise<MediaStream> {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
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
          "Caméra en direct indisponible dans ce navigateur. Utilisez « Photo QR » ou saisissez le code."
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
            detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string; format: string }>>;
          };
        }).BarcodeDetector;

        const detector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13'] })
          : null;

        const scanLoop = async () => {
          if (!active || !videoRef.current) return;
          const video = videoRef.current;

          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            if (detector) {
              try {
                const hits = await detector.detect(video);
                if (hits.length > 0 && hits[0].rawValue) {
                  const code = extractTrackingCode(hits[0].rawValue);
                  const method = hits[0].format === 'qr_code' ? 'qr' : 'barcode';
                  onDetected(code, method);
                  return;
                }
              } catch {
                // Fall through to jsQR
              }
            }

            if (canvasRef.current && video.videoWidth > 0) {
              const canvas = canvasRef.current;
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const qr = jsQR(imgData.data, imgData.width, imgData.height);
                if (qr?.data) {
                  onDetected(extractTrackingCode(qr.data), 'qr');
                  return;
                }
              }
            }
          }

          rafId = requestAnimationFrame(() => {
            void scanLoop();
          });
        };

        rafId = requestAnimationFrame(() => {
          void scanLoop();
        });
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            "Caméra en direct bloquée (autorisation ou aperçu intégré). Utilisez « Prendre une photo QR » ou saisissez le code ci-dessous."
          );
        } else {
          setCameraError(
            "Caméra en direct indisponible sur cet appareil. Utilisez « Prendre une photo QR » ou saisissez le code ci-dessous."
          );
        }
      }
    }

    void startCamera();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [onDetected, cameraRetryKey]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    onDetected(extractTrackingCode(manualInput), 'qr');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden border border-slate-200 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-emerald-700" />
            <h3 className="text-base font-bold text-slate-900">Scanner QR ou Code-barres</h3>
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

        <div className="p-5 space-y-4">
          <div className="relative aspect-[4/3] bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center">
            {cameraError ? (
              <div className="p-5 text-center space-y-3 text-slate-200">
                <QrCode className="w-10 h-10 mx-auto text-slate-400" />
                <p className="text-xs sm:text-sm leading-relaxed">{cameraError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCameraRetryKey((k) => k + 1)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-lg min-h-[38px]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Réessayer caméra
                  </button>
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

          <label className="w-full flex items-center justify-center gap-2 px-4 py-3 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl cursor-pointer min-h-[44px]">
            <ImagePlus className="w-4 h-4 text-emerald-700" />
            Prendre une photo du QR / Code-barres
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleScanPhotoFile(e)}
              className="hidden"
            />
          </label>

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
        </div>
      </div>
    </div>
  );
}
