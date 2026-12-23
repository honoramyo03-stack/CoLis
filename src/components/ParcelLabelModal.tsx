import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Parcel, formatDateTime, formatMGA, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, resolveOptionLabel } from '../types/logistics';
import { generateBarcodeSvgDataUrl, generateQrPngDataUrl, generateQrSvgDataUrl } from '../utils/labelMedia';
import { downloadParcelLabelPdf } from '../utils/pdfExport';
import { buildParcelQrPayload } from '../utils/qrPayload';

interface ParcelLabelModalProps {
  parcel: Parcel;
  onClose: () => void;
}

export function ParcelLabelModal({ parcel, onClose }: ParcelLabelModalProps) {
  const { catalogOptions } = useAuth();
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [qrUrl, setQrUrl] = useState<string>('');

  const [selectedPiece, setSelectedPiece] = useState<number>(0); // 0 = fiche principale, 1..N = pièce i/N
  const effectiveCode = selectedPiece > 0 ? `${parcel.trackingCode}-${selectedPiece}` : parcel.trackingCode;
  const qrPayload = useMemo(() => {
    const base = buildParcelQrPayload(parcel, catalogOptions);
    return selectedPiece > 0 ? `${effectiveCode}` : base;
  }, [parcel, catalogOptions, selectedPiece, effectiveCode]);
  const barcodeUrl = useMemo(
    () => generateBarcodeSvgDataUrl(effectiveCode, { height: 54, showText: true }),
    [effectiveCode]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const svgUrl = await generateQrSvgDataUrl(qrPayload);
        if (!cancelled) setQrUrl(svgUrl);
      } catch {
        try {
          const pngUrl = await generateQrPngDataUrl(qrPayload);
          if (!cancelled) setQrUrl(pngUrl);
        } catch {
          if (!cancelled) setQrUrl('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  const handlePrint = () => {
    document.body.setAttribute('data-printing-modal', 'true');
    const cleanup = () => {
      document.body.removeAttribute('data-printing-modal');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1500);
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await downloadParcelLabelPdf(parcel, catalogOptions);
    } finally {
      setDownloadingPdf(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 print-modal-backdrop">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl print-modal-card">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 no-print shrink-0">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Étiquette & Reçu d&apos;expédition</h3>
            <p className="text-xs text-slate-500 font-mono tabular-nums">{effectiveCode}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Label Surface */}
        <div className="p-6 overflow-y-auto flex-1 print-modal-body space-y-4">
          {parcel.parcelCount > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 no-print">
              <span className="text-xs font-medium text-slate-500 mr-1">Sous-étiquettes :</span>
              <button
                type="button"
                onClick={() => setSelectedPiece(0)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg ${
                  selectedPiece === 0 ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Globale
              </button>
              {Array.from({ length: Math.min(20, parcel.parcelCount) }, (_, i) => i + 1).map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedPiece(idx)}
                  className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-lg ${
                    selectedPiece === idx ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {idx}/{parcel.parcelCount}
                </button>
              ))}
            </div>
          )}

          <div className="border-2 border-slate-900 rounded-xl p-5 space-y-4 bg-white text-slate-900">
            <div className="flex items-start justify-between border-b border-slate-300 pb-3">
              <div>
                <div className="text-xl font-extrabold tracking-tight">TanaColis</div>
                <div className="text-xs text-slate-600">Antananarivo · Toamasina · Mananara Nord</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">
                  {selectedPiece > 0 ? `Pièce ${selectedPiece}/${parcel.parcelCount}` : 'Reçu N°'}
                </div>
                <div className="font-mono text-sm font-bold tabular-nums">
                  {selectedPiece > 0 ? effectiveCode : parcel.receiptNumber || '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-sm border-b border-slate-300 pb-3">
              <div>
                <div className="text-xs text-slate-500">Départ</div>
                <div className="font-semibold">{parcel.originAgencyName}</div>
                <div className="text-xs text-slate-600 mt-1">Exp. : {parcel.senderName}</div>
                <div className="text-xs font-mono text-slate-600 tabular-nums">{parcel.senderPhone}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Destination</div>
                <div className="font-semibold">{parcel.destinationAgencyName}</div>
                <div className="text-xs text-slate-600 mt-1">Dest. : {parcel.recipientName}</div>
                <div className="text-xs font-mono text-slate-600 tabular-nums">{parcel.recipientPhone}</div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b border-slate-300 pb-3">
              <div className="space-y-1 text-xs flex-1">
                <div>
                  <span className="text-slate-500">Contenu : </span>
                  <span className="font-medium">{parcel.contentDescription}</span>
                </div>
                <div className="tabular-nums">
                  <span className="text-slate-500">Colis : </span>
                  <span className="font-semibold">
                    {selectedPiece > 0 ? `${selectedPiece} / ${parcel.parcelCount}` : parcel.parcelCount}
                  </span>
                  {' · '}
                  <span className="text-slate-500">Poids : </span>
                  <span className="font-semibold">{parcel.weightKg} kg</span>
                  {parcel.fragile ? ' · FRAGILE' : ''}
                </div>
                <div className="tabular-nums">
                  <span className="text-slate-500">Frais : </span>
                  <span className="font-bold">{formatMGA(parcel.priceMGA)}</span>
                  {' · '}
                  <span>{resolveOptionLabel(parcel.paymentMethod, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method')}</span>
                  {' ('}
                  <span className="font-semibold">{PAYMENT_STATUS_LABELS[parcel.paymentStatus]}</span>
                  {')'}
                </div>
                <div className="text-slate-500 tabular-nums">Créé le : {formatDateTime(parcel.createdAt)}</div>
              </div>
              <div className="shrink-0 bg-white p-1.5 border border-slate-200 rounded-lg text-center">
                {qrUrl ? (
                  <img
                    src={qrUrl}
                    alt={`QR Code ${effectiveCode}`}
                    className="w-28 h-28 object-contain mx-auto"
                  />
                ) : (
                  <div className="w-28 h-28 bg-slate-100 animate-pulse rounded mx-auto" />
                )}
                <div className="text-[10px] text-slate-500 mt-1">
                  {selectedPiece > 0 ? `Pièce ${selectedPiece}/${parcel.parcelCount}` : 'Fiche complète QR'}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center pt-1">
              <img
                src={barcodeUrl}
                alt={`Code-barres ${effectiveCode}`}
                className="max-w-full h-16 object-contain"
              />
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 no-print shrink-0">
          {qrUrl && (
            <a
              href={qrUrl}
              download={`${parcel.trackingCode}-qr.svg`}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg min-h-[40px]"
            >
              <Download className="w-3.5 h-3.5" />
              QR SVG
            </a>
          )}
          <a
            href={barcodeUrl}
            download={`${parcel.trackingCode}-barcode.svg`}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg min-h-[40px]"
          >
            <Download className="w-3.5 h-3.5" />
            Code-barres SVG
          </a>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg min-h-[40px]"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimer
          </button>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            {downloadingPdf ? 'Génération...' : 'Télécharger étiquette PDF'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
