import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, QrCode, X } from 'lucide-react';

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
  const [manualInput, setManualInput] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError("La caméra n'est pas disponible sur ce navigateur.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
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
      } catch {
        setCameraError(
          "Accès caméra refusé ou indisponible. Saisissez le code manuellement ci-dessous."
        );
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
  }, [onDetected]);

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
              <div className="p-6 text-center space-y-2 text-slate-200">
                <QrCode className="w-10 h-10 mx-auto text-slate-400" />
                <p className="text-sm">{cameraError}</p>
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

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Saisie rapide (ex. 261207-0001)"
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
