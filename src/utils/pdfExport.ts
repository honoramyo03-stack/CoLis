import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  CatalogOption,
  PARCEL_STATUS_META,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  Parcel,
  formatDateTime,
  formatMGA,
  resolveOptionLabel,
} from '../types/logistics';

import { buildParcelQrPayload, buildTrackingQrPayload } from './qrPayload';

export interface PdfMovementItem {
  id: string;
  statusLabel: string;
  checkpointName: string;
  note?: string;
  actorName?: string;
  createdAt?: unknown;
}

function cleanPdfText(raw: string | number | undefined | null): string {
  if (raw === undefined || raw === null) return '';
  return String(raw)
    .replace(/→/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/…/g, '...')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
}

function savePdfBlob(doc: jsPDF, filename: string): void {
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function svgUrlToPngDataUrl(
  url: string,
  scale = 2
): Promise<{ dataUrl: string; aspect: number } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const svgText = await res.text();
    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const objUrl = URL.createObjectURL(svgBlob);

    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const natW = img.naturalWidth || 300;
        const natH = img.naturalHeight || 100;
        const canvas = document.createElement('canvas');
        canvas.width = natW * scale;
        canvas.height = natH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objUrl);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png');
        URL.revokeObjectURL(objUrl);
        resolve({ dataUrl, aspect: natW / natH });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    });
  } catch {
    return null;
  }
}

async function getQrAndBarcodePngs(
  trackingCode: string,
  qrPayload: string
): Promise<{
  qrPng: string | null;
  barcodeImg: { dataUrl: string; aspect: number } | null;
}> {
  const qrUrl = `/api/labels/${encodeURIComponent(trackingCode)}/qrcode.svg?payload=${encodeURIComponent(qrPayload)}`;
  const barcodeUrl = `/api/labels/${encodeURIComponent(trackingCode)}/barcode.svg`;

  let qrPng: string | null = null;
  try {
    qrPng = await QRCode.toDataURL(qrPayload, {
      width: 340,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  } catch {
    const qrFromServer = await svgUrlToPngDataUrl(qrUrl, 2);
    qrPng = qrFromServer?.dataUrl || null;
  }

  const barcodeImg = await svgUrlToPngDataUrl(barcodeUrl, 2);
  return { qrPng, barcodeImg };
}

export async function downloadMovementsPdf(params: {
  trackingCode: string;
  originLabel: string;
  destinationLabel: string;
  currentStatusLabel: string;
  weightKg?: number;
  parcel?: Parcel;
  movements: PdfMovementItem[];
  catalogOptions?: CatalogOption[];
}): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let y = 16;

  const qrPayload = params.parcel
    ? buildParcelQrPayload(params.parcel, params.catalogOptions)
    : buildTrackingQrPayload(params);

  const { qrPng, barcodeImg } = await getQrAndBarcodePngs(params.trackingCode, qrPayload);

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('TanaColis - Releve des mouvements', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  y += 5;
  doc.text('Axe Antananarivo -> Toamasina -> Soanierana-Ivongo -> Mananara Nord', margin, y);
  doc.text(cleanPdfText(`Edite le : ${formatDateTime(new Date())}`), pageWidth - margin, y, {
    align: 'right',
  });

  y += 4;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Summary + QR & Barcode Identification Card
  const boxHeight = params.parcel ? 54 : 42;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, boxHeight, 2, 2, 'FD');

  const textColWidth = contentWidth - 42;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('CODE COLIS', margin + 4, y + 5.5);
  doc.text('TRAJET', margin + 38, y + 5.5);
  doc.text('STATUT ACTUEL', margin + 96, y + 5.5);
  doc.text('POIDS', margin + 128, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(params.trackingCode), margin + 4, y + 11.5);

  doc.setFontSize(8.5);
  const routeLines = doc.splitTextToSize(
    cleanPdfText(`${params.originLabel} -> ${params.destinationLabel}`),
    55
  );
  doc.text(routeLines.slice(0, 2), margin + 38, y + 11);

  doc.setTextColor(4, 120, 87);
  const statusLines = doc.splitTextToSize(cleanPdfText(params.currentStatusLabel), 30);
  doc.text(statusLines.slice(0, 2), margin + 96, y + 11);

  doc.setTextColor(15, 23, 42);
  doc.text(params.weightKg ? `${params.weightKg} kg` : '-', margin + 128, y + 11.5);

  if (params.parcel) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      cleanPdfText(`Exp. : ${params.parcel.senderName} (${params.parcel.senderPhone})`).slice(0, 42),
      margin + 4,
      y + 19.5
    );
    doc.text(
      cleanPdfText(`Dest. : ${params.parcel.recipientName} (${params.parcel.recipientPhone})`).slice(0, 42),
      margin + 72,
      y + 19.5
    );
    doc.text(
      cleanPdfText(
        `Contenu : ${params.parcel.contentDescription} · ${formatMGA(params.parcel.priceMGA)} (${PAYMENT_STATUS_LABELS[params.parcel.paymentStatus]})`
      ).slice(0, 82),
      margin + 4,
      y + 24.5
    );
  }

  // Code128 Barcode inside summary box (left/bottom area)
  if (barcodeImg) {
    const barH = 18;
    const barW = Math.min(textColWidth - 10, barH * barcodeImg.aspect);
    const barY = params.parcel ? y + 32 : y + 20;
    doc.addImage(barcodeImg.dataUrl, 'PNG', margin + 4, barY, barW, barH);
  }

  // QR Code inside summary box (right side)
  if (qrPng) {
    const qrY = params.parcel ? y + 8 : y + 5;
    doc.addImage(qrPng, 'PNG', pageWidth - margin - 35, qrY, 31, 31);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Fiche complete QR', pageWidth - margin - 19.5, qrY + 34, { align: 'center' });
  }

  y += boxHeight + 6;

  // Table Header
  const colDate = margin;
  const colCheckpoint = margin + 36;
  const colStatus = margin + 82;
  const colNote = margin + 126;

  const drawTableHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, contentWidth, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Date & Heure', colDate + 2, topY + 5.5);
    doc.text('Point de passage', colCheckpoint + 2, topY + 5.5);
    doc.text('Mouvement / Statut', colStatus + 2, topY + 5.5);
    doc.text('Details', colNote + 2, topY + 5.5);
    return topY + 10;
  };

  y = drawTableHeader(y);

  if (params.movements.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('Aucun mouvement enregistre pour ce colis.', margin + 2, y + 4);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);

    for (const item of params.movements) {
      const dateStr = cleanPdfText(formatDateTime(item.createdAt));
      const cpLines = doc.splitTextToSize(cleanPdfText(item.checkpointName), 42);
      const stLines = doc.splitTextToSize(cleanPdfText(item.statusLabel), 40);
      const detailText = cleanPdfText(
        `${item.note || '-'}${item.actorName ? ` · Agent : ${item.actorName}` : ''}`
      );
      const detailLines = doc.splitTextToSize(detailText, pageWidth - margin - colNote - 2);
      const maxLines = Math.max(1, cpLines.length, stLines.length, detailLines.length);
      const rowHeight = maxLines * 4.2 + 4;

      if (y + rowHeight > pageHeight - 16) {
        doc.addPage();
        y = 16;
        y = drawTableHeader(y);
      }

      doc.setTextColor(71, 85, 105);
      doc.text(dateStr, colDate + 2, y + 3.5);

      doc.setTextColor(15, 23, 42);
      doc.text(cpLines, colCheckpoint + 2, y + 3.5);

      doc.setFont('helvetica', 'bold');
      doc.text(stLines, colStatus + 2, y + 3.5);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(detailLines, colNote + 2, y + 3.5);

      y += rowHeight;
      doc.setDrawColor(241, 245, 249);
      doc.line(margin, y - 1, pageWidth - margin, y - 1);
    }
  }

  savePdfBlob(doc, `mouvements-${cleanPdfText(params.trackingCode)}.pdf`);
}

export async function downloadParcelLabelPdf(parcel: Parcel, catalogOptions?: CatalogOption[]): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 15;
  const boxWidth = 180;
  const y = 18;

  const qrPayload = buildParcelQrPayload(parcel, catalogOptions);
  const { qrPng, barcodeImg } = await getQrAndBarcodePngs(parcel.trackingCode, qrPayload);

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.roundedRect(margin, y, boxWidth, 128, 3, 3, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('TanaColis', margin + 6, y + 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Antananarivo · Toamasina · Mananara Nord', margin + 6, y + 15);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`Code : ${parcel.trackingCode}`), margin + boxWidth - 6, y + 10, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(cleanPdfText(`Recu : ${parcel.receiptNumber || '-'}`), margin + boxWidth - 6, y + 15, {
    align: 'right',
  });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(margin + 5, y + 19, margin + boxWidth - 5, y + 19);

  // Origin & Destination
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('DEPART', margin + 6, y + 25);
  doc.text('DESTINATION', margin + 95, y + 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(parcel.originAgencyName), margin + 6, y + 31);
  doc.text(cleanPdfText(parcel.destinationAgencyName), margin + 95, y + 31);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(cleanPdfText(`Exp. : ${parcel.senderName} (${parcel.senderPhone})`), margin + 6, y + 37);
  doc.text(cleanPdfText(`Dest. : ${parcel.recipientName} (${parcel.recipientPhone})`), margin + 95, y + 37);

  doc.line(margin + 5, y + 42, margin + boxWidth - 5, y + 42);

  // Details + QR
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const contentLines = doc.splitTextToSize(
    cleanPdfText(`Contenu : ${parcel.contentDescription}`),
    120
  );
  doc.text(contentLines.slice(0, 2), margin + 6, y + 49);

  doc.text(
    cleanPdfText(
      `Colis : ${parcel.parcelCount} · Poids : ${parcel.weightKg} kg${parcel.fragile ? ' · FRAGILE' : ''}`
    ),
    margin + 6,
    y + 60
  );
  doc.text(
    cleanPdfText(
      `Tarif : ${formatMGA(parcel.priceMGA)} · ${resolveOptionLabel(parcel.paymentMethod, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method')} (${PAYMENT_STATUS_LABELS[parcel.paymentStatus]})`
    ),
    margin + 6,
    y + 66
  );
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(cleanPdfText(`Cree le : ${formatDateTime(parcel.createdAt)}`), margin + 6, y + 73);

  if (qrPng) {
    doc.addImage(qrPng, 'PNG', margin + boxWidth - 42, y + 45, 36, 36);
  }

  doc.line(margin + 5, y + 86, margin + boxWidth - 5, y + 86);

  if (barcodeImg) {
    const barH = 26;
    const barW = Math.min(boxWidth - 20, barH * barcodeImg.aspect);
    doc.addImage(barcodeImg.dataUrl, 'PNG', margin + (boxWidth - barW) / 2, y + 91, barW, barH);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(cleanPdfText(parcel.trackingCode), margin + boxWidth / 2, y + 106, { align: 'center' });
  }

  savePdfBlob(doc, `etiquette-${cleanPdfText(parcel.trackingCode)}.pdf`);
}

export function downloadAdminReportPdf(params: {
  parcels: Parcel[];
  deliveredCount: number;
  delayedCount: number;
  alertCount: number;
  revenuePaidMGA: number;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  let y = 14;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('TanaColis - Rapport Logistique & Expeditions', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(cleanPdfText(`Edite le : ${formatDateTime(new Date())}`), pageWidth - margin, y, {
    align: 'right',
  });

  y += 7;
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    cleanPdfText(
      `Total : ${params.parcels.length} colis · Livres : ${params.deliveredCount} · Retards : ${params.delayedCount} · Incidents : ${params.alertCount} · Revenus encaisses : ${formatMGA(params.revenuePaidMGA)}`
    ),
    margin,
    y
  );

  y += 6;
  const drawHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, pageWidth - margin * 2, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Code', margin + 2, topY + 5);
    doc.text('Trajet', margin + 32, topY + 5);
    doc.text('Expediteur -> Destinataire', margin + 102, topY + 5);
    doc.text('Poids', margin + 182, topY + 5);
    doc.text('Tarif', margin + 202, topY + 5);
    doc.text('Statut', margin + 236, topY + 5);
    return topY + 9.5;
  };

  y = drawHeader(y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  for (const p of params.parcels) {
    if (y > pageHeight - 14) {
      doc.addPage();
      y = 14;
      y = drawHeader(y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(p.trackingCode), margin + 2, y + 3.5);
    doc.text(cleanPdfText(`${p.originAgencyName} -> ${p.destinationAgencyName}`).slice(0, 42), margin + 32, y + 3.5);
    doc.text(cleanPdfText(`${p.senderName} -> ${p.recipientName}`).slice(0, 46), margin + 102, y + 3.5);
    doc.text(`${p.weightKg} kg`, margin + 182, y + 3.5);
    doc.text(cleanPdfText(formatMGA(p.priceMGA)), margin + 202, y + 3.5);
    doc.text(cleanPdfText(PARCEL_STATUS_META[p.status]?.shortLabel || p.status), margin + 236, y + 3.5);

    y += 6.5;
    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y - 1, pageWidth - margin, y - 1);
  }

  const dayStr = new Date().toISOString().slice(0, 10);
  savePdfBlob(doc, `rapport-tanacolis-${dayStr}.pdf`);
}
