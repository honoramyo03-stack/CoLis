import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  Parcel,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  TRANSPORT_MODE_LABELS,
  formatDateTime,
  formatMGA,
  resolveOptionLabel,
} from '../types/logistics';
import { generateBarcodeSvgDataUrl, generateQrPngDataUrl, generateQrSvgDataUrl } from '../utils/labelMedia';
import { downloadMovementsPdf } from '../utils/pdfExport';
import { buildParcelQrPayload, buildTrackingQrPayload } from '../utils/qrPayload';

export interface PrintableMovementItem {
  id: string;
  statusLabel: string;
  checkpointName: string;
  note?: string;
  actorName?: string;
  scanMethod?: string;
  createdAt?: unknown;
}

interface ParcelMovementsPrintModalProps {
  trackingCode: string;
  originLabel: string;
  destinationLabel: string;
  currentStatusLabel: string;
  weightKg?: number;
  parcel?: Parcel;
  movements: PrintableMovementItem[];
  onClose: () => void;
}

export function ParcelMovementsPrintModal({
  trackingCode,
  originLabel,
  destinationLabel,
  currentStatusLabel,
  weightKg,
  parcel,
  movements,
  onClose,
}: ParcelMovementsPrintModalProps) {
  const { catalogOptions } = useAuth();
  const [downloading, setDownloading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const qrPayload = useMemo(
    () =>
      parcel
        ? buildParcelQrPayload(parcel, catalogOptions)
        : buildTrackingQrPayload({
            trackingCode,
            originLabel,
            destinationLabel,
            currentStatusLabel,
            weightKg,
          }),
    [parcel, catalogOptions, trackingCode, originLabel, destinationLabel, currentStatusLabel, weightKg]
  );

  const barcodeDataUrl = useMemo(
    () => generateBarcodeSvgDataUrl(trackingCode, { height: 54, showText: true }),
    [trackingCode]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const svgUrl = await generateQrSvgDataUrl(qrPayload);
        if (!cancelled) setQrDataUrl(svgUrl);
      } catch {
        try {
          const pngUrl = await generateQrPngDataUrl(qrPayload);
          if (!cancelled) setQrDataUrl(pngUrl);
        } catch {
          if (!cancelled) setQrDataUrl('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadMovementsPdf({
        trackingCode,
        originLabel,
        destinationLabel,
        currentStatusLabel,
        weightKg,
        parcel,
        movements,
        catalogOptions,
      });
    } finally {
      setDownloading(false);
    }
  };

  const handlePrintPage = () => {
    document.body.setAttribute('data-printing-modal', 'true');
    const cleanup = () => {
      document.body.removeAttribute('data-printing-modal');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1500);
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 print-modal-backdrop">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl print-modal-card">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 no-print shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900">Fiche des mouvements du colis (PDF)</h3>
            <p className="text-xs font-mono text-slate-500 tabular-nums">{trackingCode}</p>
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

        <div className="p-6 overflow-y-auto flex-1 space-y-5 text-slate-900 print-modal-body">
          <div className="flex items-start justify-between border-b border-slate-300 pb-4">
            <div>
              <div className="text-xl font-extrabold tracking-tight">TanaColis — Relevé de mouvements</div>
              <div className="text-xs text-slate-600 mt-0.5">
                Axe Antananarivo · Toamasina · Soanierana-Ivongo · Mananara Nord
              </div>
            </div>
            <div className="text-right text-xs">
              <div className="text-slate-500">Édité le</div>
              <div className="font-mono font-semibold tabular-nums">{formatDateTime(new Date())}</div>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-3 flex-1">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Code colis</div>
                    <div className="font-mono font-bold text-sm mt-0.5">{trackingCode}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Poids</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">
                      {weightKg ? `${weightKg} kg` : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Trajet</div>
                    <div className="font-semibold mt-0.5">
                      {originLabel} → {destinationLabel}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Statut actuel</div>
                    <div className="font-semibold text-emerald-800 mt-0.5">{currentStatusLabel}</div>
                  </div>
                </div>

                {parcel && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
                    <div>
                      <span className="text-slate-500">Exp. : </span>
                      <span className="font-semibold">{parcel.senderName}</span>
                      <span className="font-mono text-slate-600"> ({parcel.senderPhone})</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Dest. : </span>
                      <span className="font-semibold">{parcel.recipientName}</span>
                      <span className="font-mono text-slate-600"> ({parcel.recipientPhone})</span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-500">Contenu : </span>
                      <span className="font-medium">{parcel.contentDescription}</span>
                      {' · '}
                      <span className="font-mono font-semibold">{formatMGA(parcel.priceMGA)}</span>
                      {' ('}
                      {resolveOptionLabel(parcel.paymentMethod, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method')} · {PAYMENT_STATUS_LABELS[parcel.paymentStatus]}
                      {')'}
                      {' · '}
                      {resolveOptionLabel(parcel.transportMode, TRANSPORT_MODE_LABELS, catalogOptions, 'transport_mode')}
                      {parcel.fragile ? ' · FRAGILE' : ''}
                    </div>
                  </div>
                )}
              </div>

              <div className="shrink-0 bg-white p-1.5 border border-slate-200 rounded-lg self-start sm:self-center text-center">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR Code ${trackingCode}`}
                    className="w-24 h-24 object-contain mx-auto"
                  />
                ) : (
                  <div className="w-24 h-24 bg-slate-100 animate-pulse rounded mx-auto" />
                )}
                <div className="text-[10px] text-slate-500 mt-1">Fiche complète QR</div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 flex justify-center bg-white rounded-lg p-2">
              <img
                src={barcodeDataUrl}
                alt={`Code-barres ${trackingCode}`}
                className="max-w-full h-14 object-contain"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3 font-semibold">Date & Heure</th>
                  <th className="py-2.5 px-3 font-semibold">Point de passage</th>
                  <th className="py-2.5 px-3 font-semibold">Mouvement / Statut</th>
                  <th className="py-2.5 px-3 font-semibold">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      Aucun mouvement enregistré.
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-600">
                        {formatDateTime(m.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 font-medium">{m.checkpointName}</td>
                      <td className="py-2.5 px-3 font-semibold">{m.statusLabel}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {m.note || '—'}
                        {m.actorName ? ` · Agent : ${m.actorName}` : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 no-print shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
          >
            Fermer
          </button>
          <button
            type="button"
            onClick={handlePrintPage}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl min-h-[40px]"
          >
            <Printer className="w-4 h-4" />
            Imprimer
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Génération...' : 'Télécharger PDF'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
