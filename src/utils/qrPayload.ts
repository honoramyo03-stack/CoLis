import {
  CatalogOption,
  PARCEL_STATUS_META,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  Parcel,
  TRANSPORT_MODE_LABELS,
  formatDateTime,
  formatMGA,
  resolveOptionLabel,
} from '../types/logistics';

function normalizeQrLine(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/→/g, '->')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildParcelQrPayload(parcel: Parcel, catalogOptions?: CatalogOption[]): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const trackUrl = `${origin}/?track=${encodeURIComponent(parcel.trackingCode)}`;
  const statusLabel = PARCEL_STATUS_META[parcel.status]?.label || parcel.status;
  const modeLabel = resolveOptionLabel(parcel.transportMode, TRANSPORT_MODE_LABELS, catalogOptions, 'transport_mode');
  const payMethod = resolveOptionLabel(parcel.paymentMethod, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method');
  const payStatus = PAYMENT_STATUS_LABELS[parcel.paymentStatus] || parcel.paymentStatus;

  const lines = [
    'TANACOLIS',
    `Code: ${parcel.trackingCode}`,
    parcel.receiptNumber ? `Recu: ${parcel.receiptNumber}` : '',
    `Statut: ${statusLabel}`,
    `Trajet: ${parcel.originAgencyName} -> ${parcel.destinationAgencyName}`,
    parcel.currentAgencyName ? `Position: ${parcel.currentAgencyName}` : '',
    `Expediteur: ${parcel.senderName} (${parcel.senderPhone})`,
    `Destinataire: ${parcel.recipientName} (${parcel.recipientPhone})`,
    parcel.deliveryAddress ? `Livraison: ${parcel.deliveryAddress}` : '',
    `Contenu: ${parcel.contentDescription}`,
    `Colis: ${parcel.parcelCount} | Poids: ${parcel.weightKg} kg${parcel.dimensions ? ` | Dim: ${parcel.dimensions}` : ''}`,
    `Mode: ${modeLabel} | Fragile: ${parcel.fragile ? 'Oui' : 'Non'}`,
    `Tarif: ${formatMGA(parcel.priceMGA)} (${payMethod} - ${payStatus})`,
    parcel.assignedVehiclePlate ? `Vehicule: ${parcel.assignedVehiclePlate}` : '',
    parcel.createdAt ? `Date: ${formatDateTime(parcel.createdAt)}` : '',
    `Suivi: ${trackUrl}`,
  ]
    .map(normalizeQrLine)
    .filter(Boolean);

  return lines.join('\n');
}

export function buildTrackingQrPayload(params: {
  trackingCode: string;
  originLabel: string;
  destinationLabel: string;
  currentStatusLabel: string;
  weightKg?: number;
}): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const trackUrl = `${origin}/?track=${encodeURIComponent(params.trackingCode)}`;

  const lines = [
    'TANACOLIS',
    `Code: ${params.trackingCode}`,
    `Statut: ${params.currentStatusLabel}`,
    `Trajet: ${params.originLabel} -> ${params.destinationLabel}`,
    params.weightKg ? `Poids: ${params.weightKg} kg` : '',
    `Suivi: ${trackUrl}`,
  ]
    .map(normalizeQrLine)
    .filter(Boolean);

  return lines.join('\n');
}
