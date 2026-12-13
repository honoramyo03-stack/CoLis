import { PARCEL_STATUS_META, Parcel, ParcelStatus } from '../types/logistics';

export function normalizeMadagascarPhoneForWhatsApp(rawPhone: string | undefined): string {
  const digits = (rawPhone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('261')) return digits;
  if (digits.startsWith('0') && digits.length >= 9) return `261${digits.slice(1)}`;
  return digits;
}

export function buildParcelAlertMessage(params: {
  parcel: Parcel;
  status: ParcelStatus;
  checkpointCity?: string;
  includePickupCode?: boolean;
}): string {
  const { parcel, status, checkpointCity, includePickupCode } = params;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const trackingUrl = origin ? `${origin}/?track=${encodeURIComponent(parcel.trackingCode)}` : parcel.trackingCode;
  const statusLabel = PARCEL_STATUS_META[status]?.label || status;
  const locationLabel = checkpointCity || parcel.currentAgencyName || parcel.originAgencyName;

  const shouldIncludeCode =
    Boolean(parcel.pickupCode) &&
    (includePickupCode ||
      status === 'enregistre' ||
      status === 'arrive_agence' ||
      status === 'en_livraison');

  const lines = [
    `TanaColis — Colis ${parcel.trackingCode}`,
    `Trajet : ${parcel.originAgencyName} -> ${parcel.destinationAgencyName}`,
    `Étape : ${statusLabel} (${locationLabel})`,
  ];

  if (shouldIncludeCode && parcel.pickupCode) {
    lines.push(`Code secret de retrait : ${parcel.pickupCode}`);
  }

  if (parcel.paymentStatus !== 'paye') {
    lines.push(`Règlement : ${parcel.priceMGA.toLocaleString('fr-FR')} Ar (${parcel.paymentStatus === 'partiel' ? 'partiellement payé' : 'à régler'})`);
  }

  lines.push(`Suivi en direct : ${trackingUrl}`);
  return lines.join('\n');
}

export function buildWhatsAppUrl(phone: string | undefined, message: string): string | null {
  const clean = normalizeMadagascarPhoneForWhatsApp(phone);
  if (!clean) return null;
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export function buildSmsUrl(phone: string | undefined, message: string): string | null {
  const trimmed = (phone || '').trim();
  if (!trimmed) return null;
  return `sms:${encodeURIComponent(trimmed)}?body=${encodeURIComponent(message)}`;
}
