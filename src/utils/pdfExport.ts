import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  CatalogOption,
  PARCEL_STATUS_META,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PaymentAccount,
  Parcel,
  formatDateTime,
  formatMGA,
  resolveOptionLabel,
} from '../types/logistics';

import { generateCode128Svg } from './code128';
import { svgTextToPngDataUrl } from './labelMedia';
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

async function getQrAndBarcodePngs(
  trackingCode: string,
  qrPayload: string
): Promise<{
  qrPng: string | null;
  barcodeImg: { dataUrl: string; aspect: number } | null;
}> {
  let qrPng: string | null = null;
  try {
    qrPng = await QRCode.toDataURL(qrPayload, {
      width: 340,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  } catch {
    try {
      const qrSvg = await QRCode.toString(qrPayload, { type: 'svg', margin: 1, width: 220 });
      const qrFromSvg = await svgTextToPngDataUrl(qrSvg, 2);
      qrPng = qrFromSvg?.dataUrl || null;
    } catch {
      qrPng = null;
    }
  }

  const barcodeSvg = generateCode128Svg(trackingCode, { height: 54, showText: true });
  const barcodeImg = await svgTextToPngDataUrl(barcodeSvg, 2);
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

export function downloadVehicleManifestPdf(params: {
  manifestNumber: string;
  vehiclePlate: string;
  driverName?: string;
  driverPhone?: string;
  originLabel: string;
  destinationLabel: string;
  actionLabel: string;
  agentName: string;
  parcels: Parcel[];
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  let y = 14;

  const totalCount = params.parcels.reduce((sum, p) => sum + Math.max(1, p.parcelCount || 1), 0);
  const totalWeight = params.parcels.reduce((sum, p) => sum + (Number(p.weightKg) || 0), 0);
  const totalCollectMGA = params.parcels
    .filter((p) => p.paymentStatus !== 'paye')
    .reduce((sum, p) => sum + (Number(p.priceMGA) || 0), 0);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`TanaColis - Bordereau de route ${params.manifestNumber}`), margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(cleanPdfText(`Edite le : ${formatDateTime(new Date())}`), pageWidth - margin, y, {
    align: 'right',
  });

  y += 6.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`Vehicule : ${params.vehiclePlate}`), margin + 4, y + 6);
  doc.text(
    cleanPdfText(`Chauffeur : ${params.driverName || 'Non renseigne'}${params.driverPhone ? ` (${params.driverPhone})` : ''}`),
    margin + 68,
    y + 6
  );
  doc.text(cleanPdfText(`Etape : ${params.actionLabel} -> ${params.destinationLabel}`), margin + 160, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    cleanPdfText(
      `Depart : ${params.originLabel} · Total : ${params.parcels.length} fiches (${totalCount} colis, ${totalWeight.toFixed(1)} kg) · Reste a encaisser : ${formatMGA(totalCollectMGA)} · Agent : ${params.agentName}`
    ),
    margin + 4,
    y + 12.5
  );

  y += 20;
  const drawHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, pageWidth - margin * 2, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Code suivi', margin + 2, topY + 5.3);
    doc.text('Origine -> Destination', margin + 32, topY + 5.3);
    doc.text('Destinataire & Tel.', margin + 104, topY + 5.3);
    doc.text('Contenu', margin + 162, topY + 5.3);
    doc.text('Poids/Nb', margin + 218, topY + 5.3);
    doc.text('Paiement', margin + 245, topY + 5.3);
    return topY + 10;
  };

  y = drawHeader(y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  for (const p of params.parcels) {
    if (y > pageHeight - 26) {
      doc.addPage();
      y = 14;
      y = drawHeader(y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(cleanPdfText(p.trackingCode), margin + 2, y + 3.5);
    doc.setFont('helvetica', 'normal');
    doc.text(cleanPdfText(`${p.originAgencyName} -> ${p.destinationAgencyName}`).slice(0, 40), margin + 32, y + 3.5);
    doc.text(cleanPdfText(`${p.recipientName} (${p.recipientPhone})`).slice(0, 32), margin + 104, y + 3.5);
    doc.text(cleanPdfText(p.contentDescription).slice(0, 30), margin + 162, y + 3.5);
    doc.text(`${p.weightKg} kg (${p.parcelCount})`, margin + 218, y + 3.5);
    const payTxt =
      p.paymentStatus === 'paye'
        ? 'Paye'
        : `${PAYMENT_STATUS_LABELS[p.paymentStatus]} (${formatMGA(p.priceMGA)})`;
    doc.text(cleanPdfText(payTxt).slice(0, 26), margin + 245, y + 3.5);

    y += 6.8;
    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y - 1, pageWidth - margin, y - 1);
  }

  // Signatures footer
  const sigY = Math.min(pageHeight - 16, y + 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(cleanPdfText(`Visa Agent (${params.agentName}) : _______________________`), margin, sigY);
  doc.text(
    cleanPdfText(`Visa Chauffeur (${params.driverName || params.vehiclePlate}) : _______________________`),
    pageWidth - margin - 105,
    sigY
  );

  savePdfBlob(doc, `manifeste-${cleanPdfText(params.vehiclePlate)}-${cleanPdfText(params.manifestNumber)}.pdf`);
}

export function downloadCashClosurePdf(params: {
  periodLabel: string;
  agencyLabel: string;
  totalBilledMGA: number;
  totalPaidMGA: number;
  totalPartialMGA: number;
  totalUnpaidMGA: number;
  byMethod: Array<{ label: string; count: number; paidMGA: number; pendingMGA: number }>;
  byAgency: Array<{ agencyName: string; count: number; paidMGA: number; pendingMGA: number }>;
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('TanaColis - Cloture de caisse', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  y += 5.5;
  doc.text(cleanPdfText(`Periode : ${params.periodLabel} · Perimetre : ${params.agencyLabel}`), margin, y);
  doc.text(cleanPdfText(`Edite le : ${formatDateTime(new Date())}`), pageWidth - margin, y, {
    align: 'right',
  });

  y += 6;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 22, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`Total facture : ${formatMGA(params.totalBilledMGA)}`), margin + 5, y + 8);
  doc.setTextColor(4, 120, 87);
  doc.text(cleanPdfText(`Encaisse (Paye) : ${formatMGA(params.totalPaidMGA)}`), margin + 96, y + 8);
  doc.setTextColor(180, 83, 9);
  doc.text(cleanPdfText(`Partiel : ${formatMGA(params.totalPartialMGA)}`), margin + 5, y + 16);
  doc.setTextColor(185, 28, 28);
  doc.text(cleanPdfText(`Reste a encaisser : ${formatMGA(params.totalUnpaidMGA)}`), margin + 96, y + 16);

  y += 30;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Ventilation par mode de paiement', margin, y);
  y += 5;
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageWidth - margin * 2, 7.5, 'F');
  doc.setFontSize(8);
  doc.text('Mode', margin + 3, y + 5);
  doc.text('Colis', margin + 88, y + 5);
  doc.text('Encaisse', margin + 116, y + 5);
  doc.text('A encaisser', margin + 154, y + 5);
  y += 10;

  doc.setFont('helvetica', 'normal');
  for (const row of params.byMethod) {
    doc.text(cleanPdfText(row.label), margin + 3, y);
    doc.text(String(row.count), margin + 88, y);
    doc.text(cleanPdfText(formatMGA(row.paidMGA)), margin + 116, y);
    doc.text(cleanPdfText(formatMGA(row.pendingMGA)), margin + 154, y);
    y += 6.5;
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Ventilation par agence', margin, y);
  y += 5;
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageWidth - margin * 2, 7.5, 'F');
  doc.setFontSize(8);
  doc.text('Agence', margin + 3, y + 5);
  doc.text('Colis', margin + 88, y + 5);
  doc.text('Encaisse', margin + 116, y + 5);
  doc.text('A encaisser', margin + 154, y + 5);
  y += 10;

  doc.setFont('helvetica', 'normal');
  for (const ag of params.byAgency) {
    doc.text(cleanPdfText(ag.agencyName).slice(0, 42), margin + 3, y);
    doc.text(String(ag.count), margin + 88, y);
    doc.text(cleanPdfText(formatMGA(ag.paidMGA)), margin + 116, y);
    doc.text(cleanPdfText(formatMGA(ag.pendingMGA)), margin + 154, y);
    y += 6.5;
  }

  const dayStr = new Date().toISOString().slice(0, 10);
  savePdfBlob(doc, `caisse-tanacolis-${dayStr}.pdf`);
}

export function downloadB2BInvoicePdf(params: {
  invoiceNumber: string;
  companyName: string;
  contactName: string;
  contactPhone: string;
  nifStat?: string;
  monthLabel: string;
  discountPercent: number;
  parcels: Parcel[];
  paymentAccounts?: PaymentAccount[];
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('TanaColis - Facture B2B mensuelle', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  y += 5.5;
  doc.text(cleanPdfText(`N° ${params.invoiceNumber} · Periode : ${params.monthLabel}`), margin, y);
  doc.text(cleanPdfText(`Edite le : ${formatDateTime(new Date())}`), pageWidth - margin, y, {
    align: 'right',
  });

  y += 8;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 22, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(params.companyName || params.contactName), margin + 4, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(cleanPdfText(`Contact : ${params.contactName} (${params.contactPhone})`), margin + 4, y + 13);
  if (params.nifStat) {
    doc.text(cleanPdfText(`NIF / STAT : ${params.nifStat}`), margin + 4, y + 18.5);
  }
  doc.text(cleanPdfText(`Remise Pro : ${params.discountPercent}%`), pageWidth - margin - 4, y + 13, {
    align: 'right',
  });

  y += 28;
  const drawHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, topY, pageWidth - margin * 2, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Code', margin + 2, topY + 5);
    doc.text('Trajet', margin + 32, topY + 5);
    doc.text('Destinataire', margin + 96, topY + 5);
    doc.text('Poids', margin + 138, topY + 5);
    doc.text('Montant', margin + 158, topY + 5);
    return topY + 10;
  };

  y = drawHeader(y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  let subtotal = 0;
  for (const p of params.parcels) {
    if (y > pageHeight - 36) {
      doc.addPage();
      y = 16;
      y = drawHeader(y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    const price = Number(p.priceMGA) || 0;
    subtotal += price;
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(p.trackingCode), margin + 2, y);
    doc.text(cleanPdfText(`${p.originAgencyName} -> ${p.destinationAgencyName}`).slice(0, 34), margin + 32, y);
    doc.text(cleanPdfText(p.recipientName).slice(0, 24), margin + 96, y);
    doc.text(`${p.weightKg} kg`, margin + 138, y);
    doc.text(cleanPdfText(formatMGA(price)), margin + 158, y);
    y += 6;
  }

  const discountAmount = Math.round((subtotal * Math.max(0, params.discountPercent)) / 100);
  const netTotal = Math.max(0, subtotal - discountAmount);

  y += 6;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin + 110, y, pageWidth - margin, y);
  y += 6;
  doc.setFontSize(9);
  doc.text(cleanPdfText(`Sous-total (${params.parcels.length} colis) :`), margin + 110, y);
  doc.text(cleanPdfText(formatMGA(subtotal)), pageWidth - margin, y, { align: 'right' });
  y += 6;
  doc.text(cleanPdfText(`Remise B2B (${params.discountPercent}%) :`), margin + 110, y);
  doc.text(cleanPdfText(`- ${formatMGA(discountAmount)}`), pageWidth - margin, y, { align: 'right' });
  y += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(4, 120, 87);
  doc.text('NET A PAYER :', margin + 110, y);
  doc.text(cleanPdfText(formatMGA(netTotal)), pageWidth - margin, y, { align: 'right' });

  const activeAccs = (params.paymentAccounts || []).filter((a) => a.isActive);
  if (activeAccs.length > 0) {
    y += 12;
    if (y > pageHeight - 30) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text('Coordonnees de paiement :', margin, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    for (const acc of activeAccs.slice(0, 6)) {
      const line = `${acc.label} : ${acc.accountNumber} — Titulaire : ${acc.accountName}${
        acc.ussdCode ? ` (USSD ${acc.ussdCode})` : ''
      }`;
      doc.text(cleanPdfText(line), margin, y);
      y += 4.5;
    }
  }

  savePdfBlob(doc, `facture-b2b-${cleanPdfText(params.invoiceNumber)}.pdf`);
}

