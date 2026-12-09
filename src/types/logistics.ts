export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'agency_manager'
  | 'agent'
  | 'driver'
  | 'courier'
  | 'client'
  | 'recipient';

export type ParcelStatus =
  | 'enregistre'
  | 'en_attente_depart'
  | 'en_transit'
  | 'arrive_toamasina'
  | 'en_route_mananara'
  | 'arrive_agence'
  | 'en_livraison'
  | 'livre'
  | 'en_retard'
  | 'signale_perdu'
  | 'annule';

export type TransportMode = 'standard' | 'express' | 'fret';
export type PaymentMethod = 'especes' | 'mvola' | 'orange_money' | 'airtel_money' | 'a_la_livraison';
export type PaymentStatus = 'paye' | 'non_paye' | 'partiel';
export type ScanMethod = 'qr' | 'barcode' | 'manual' | 'admin_override' | 'creation';
export type DisputeStatus = 'aucun' | 'ouvert' | 'resolu';

export type Permission =
  | 'view_admin_dashboard'
  | 'manage_parcels'
  | 'override_status'
  | 'delete_parcel'
  | 'manage_agents'
  | 'manage_agencies'
  | 'manage_vehicles'
  | 'manage_customers'
  | 'manage_tariffs'
  | 'view_reports'
  | 'manage_disputes'
  | 'agent_scan'
  | 'register_parcel'
  | 'deliver_parcel'
  | 'file_dispute';

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Administrateur',
  admin: 'Administrateur',
  agency_manager: "Responsable d'agence",
  agent: "Agent d'agence",
  driver: 'Chauffeur / Transporteur',
  courier: 'Livreur',
  client: 'Client / Expéditeur',
  recipient: 'Destinataire',
};

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  super_admin: [
    'view_admin_dashboard',
    'manage_parcels',
    'override_status',
    'delete_parcel',
    'manage_agents',
    'manage_agencies',
    'manage_vehicles',
    'manage_customers',
    'manage_tariffs',
    'view_reports',
    'manage_disputes',
    'agent_scan',
    'register_parcel',
    'deliver_parcel',
    'file_dispute',
  ],
  admin: [
    'view_admin_dashboard',
    'manage_parcels',
    'override_status',
    'manage_agents',
    'manage_agencies',
    'manage_vehicles',
    'manage_customers',
    'manage_tariffs',
    'view_reports',
    'manage_disputes',
    'agent_scan',
    'register_parcel',
    'deliver_parcel',
    'file_dispute',
  ],
  agency_manager: [
    'view_admin_dashboard',
    'manage_parcels',
    'manage_agents',
    'manage_vehicles',
    'manage_customers',
    'view_reports',
    'manage_disputes',
    'agent_scan',
    'register_parcel',
    'deliver_parcel',
    'file_dispute',
  ],
  agent: ['agent_scan', 'manage_customers', 'file_dispute'],
  driver: ['agent_scan'],
  courier: ['agent_scan', 'deliver_parcel'],
  client: ['file_dispute'],
  recipient: ['file_dispute'],
};

export function hasPermission(role: UserRole | undefined, perm: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(perm) ?? false;
}

export function isStaffRole(role: UserRole | undefined): boolean {
  if (!role) return false;
  return ['super_admin', 'admin', 'agency_manager', 'agent', 'driver', 'courier'].includes(role);
}

export function isAdminRole(role: UserRole | undefined): boolean {
  if (!role) return false;
  return ['super_admin', 'admin', 'agency_manager'].includes(role);
}

export const PARCEL_STATUS_META: Record<
  ParcelStatus,
  { label: string; shortLabel: string; progress: number; tone: 'neutral' | 'amber' | 'emerald' | 'crimson' }
> = {
  enregistre: { label: "Enregistré à l'agence", shortLabel: 'Enregistré', progress: 10, tone: 'neutral' },
  en_attente_depart: { label: 'En attente de départ', shortLabel: 'En attente', progress: 22, tone: 'neutral' },
  en_transit: { label: 'En transit (Tana → Toamasina)', shortLabel: 'En transit', progress: 42, tone: 'amber' },
  arrive_toamasina: { label: 'Arrivé au hub Toamasina', shortLabel: 'À Toamasina', progress: 58, tone: 'amber' },
  en_route_mananara: { label: 'En route vers Mananara Nord', shortLabel: 'Vers Mananara', progress: 74, tone: 'amber' },
  arrive_agence: { label: "Arrivé à l'agence de destination", shortLabel: 'Arrivé agence', progress: 86, tone: 'emerald' },
  en_livraison: { label: 'En cours de livraison', shortLabel: 'En livraison', progress: 94, tone: 'amber' },
  livre: { label: 'Livré au destinataire', shortLabel: 'Livré', progress: 100, tone: 'emerald' },
  en_retard: { label: 'En retard (Trajet / Météo)', shortLabel: 'En retard', progress: 55, tone: 'amber' },
  signale_perdu: { label: 'Colis signalé / incident', shortLabel: 'Signalé', progress: 50, tone: 'crimson' },
  annule: { label: 'Expédition annulée', shortLabel: 'Annulé', progress: 0, tone: 'crimson' },
};

export const NEXT_AGENT_STEP: Partial<Record<ParcelStatus, { next: ParcelStatus; label: string }>> = {
  enregistre: { next: 'en_attente_depart', label: 'Préparer au chargement' },
  en_attente_depart: { next: 'en_transit', label: 'Valider départ véhicule' },
  en_transit: { next: 'arrive_toamasina', label: 'Pointer arrivée Toamasina' },
  arrive_toamasina: { next: 'en_route_mananara', label: 'Départ vers Mananara Nord' },
  en_route_mananara: { next: 'arrive_agence', label: 'Pointer arrivée Mananara / Agence' },
  arrive_agence: { next: 'en_livraison', label: 'Remettre au livreur' },
  en_livraison: { next: 'livre', label: 'Confirmer livraison finale' },
  en_retard: { next: 'en_route_mananara', label: 'Reprendre le transit' },
};

export const TRANSPORT_MODE_LABELS: Record<TransportMode, string> = {
  standard: 'Standard (24-48h)',
  express: 'Express Prioritaire (18-24h)',
  fret: 'Fret Lourd / Marchandises',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  especes: 'Espèces en agence',
  mvola: 'MVola (Telma)',
  orange_money: 'Orange Money',
  airtel_money: 'Airtel Money',
  a_la_livraison: 'À la livraison',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paye: 'Payé',
  non_paye: 'Non payé',
  partiel: 'Partiellement payé',
};

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  agencyId?: string;
  agencyName?: string;
  status: 'active' | 'blocked' | 'inactive';
  pinCode?: string;
  badgeNumber?: string;
  jobTitle?: string;
  address?: string;
  notes?: string;
  portalKey?: string;
  photoCount?: number;
  lastDevice?: string;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortalAccess {
  id: string;
  role: 'agent' | 'admin';
  label: string;
  enabled: boolean;
  updatedAt?: unknown;
}

export interface Agency {
  id: string;
  code: string;
  name: string;
  city: string;
  corridorOrder: number;
  address?: string;
  phone?: string;
  openingHours?: string;
  openDays?: string;
  managerName?: string;
  managerUid?: string;
  isActive: boolean;
  isBlocked?: boolean;
  blockReason?: string;
  photoCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Tariff {
  id: string;
  originAgencyId: string;
  destinationAgencyId: string;
  label: string;
  basePriceMGA: number;
  pricePerKgMGA: number;
  pricePerVolumeM3MGA?: number;
  expressMultiplier?: number;
  fragileSurchargeMGA?: number;
  insuranceRatePercent?: number;
  promoDiscountPercent?: number;
  estimatedHours?: number;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface Vehicle {
  id: string;
  plateNumber: string;
  model?: string;
  type: 'camion' | 'fourgon' | 'taxi_brousse' | 'moto';
  capacityKg: number;
  driverUid?: string;
  driverName?: string;
  driverPhone?: string;
  currentAgencyId?: string;
  nextAgencyId?: string;
  status: 'at_agency' | 'in_transit' | 'maintenance';
  gpsDeviceId?: string;
  isActive?: boolean;
  photoCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Customer {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  address?: string;
  totalParcels?: number;
  isBlocked: boolean;
  blockReason?: string;
  notes?: string;
  photoCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Parcel {
  trackingCode: string;
  originAgencyId: string;
  originAgencyName: string;
  destinationAgencyId: string;
  destinationAgencyName: string;
  currentAgencyId?: string;
  currentAgencyName?: string;
  senderName: string;
  senderPhone: string;
  recipientName: string;
  recipientPhone: string;
  deliveryAddress?: string;
  pickupPoint?: string;
  contentDescription: string;
  parcelCount: number;
  weightKg: number;
  dimensions?: string;
  declaredValueMGA?: number;
  fragile: boolean;
  transportMode: TransportMode;
  priceMGA: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  receiptNumber?: string;
  status: ParcelStatus;
  assignedAgentUid?: string;
  assignedAgentName?: string;
  assignedVehicleId?: string;
  assignedVehiclePlate?: string;
  parcelPhotoDataUrl?: string;
  deliveryPhotoDataUrl?: string;
  recipientSignatureDataUrl?: string;
  internalComments?: string;
  disputeStatus?: DisputeStatus;
  isArchived?: boolean;
  photoCount?: number;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ParcelEvent {
  id: string;
  trackingCode: string;
  previousStatus?: string;
  newStatus: ParcelStatus;
  statusLabel: string;
  agencyId?: string;
  agencyName?: string;
  checkpointName: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  vehicleId?: string;
  vehiclePlate?: string;
  scanMethod: ScanMethod;
  justification?: string;
  note?: string;
  deviceInfo?: string;
  createdAt?: unknown;
}

export interface TrackingPublic {
  trackingCode: string;
  status: ParcelStatus;
  statusLabel: string;
  originCity: string;
  destinationCity: string;
  currentCheckpoint: string;
  corridorProgress: number;
  parcelCount?: number;
  weightKg?: number;
  transportMode?: TransportMode;
  fragile?: boolean;
  recipientInitials?: string;
  paymentStatus?: PaymentStatus;
  hasDeliveryProof?: boolean;
  estimatedArrivalText?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TrackingPublicEvent {
  id: string;
  status: string;
  statusLabel: string;
  checkpointName: string;
  note?: string;
  createdAt?: unknown;
}

export interface Dispute {
  id: string;
  trackingCode: string;
  reporterUid: string;
  reporterName: string;
  reporterPhone?: string;
  reason: string;
  description: string;
  status: 'ouvert' | 'en_cours' | 'resolu' | 'rejete';
  resolutionNote?: string;
  resolvedByUid?: string;
  resolvedByName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLog {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetCode?: string;
  agencyId?: string;
  deviceInfo?: string;
  createdAt?: unknown;
}

export interface Checkpoint {
  id: string;
  name: string;
  city: string;
  subtitle?: string;
  order: number;
  agencyId?: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EntityPhoto {
  id: string;
  dataUrl: string;
  fileName?: string;
  uploadedByUid: string;
  createdAt?: unknown;
}

export type PhotoEntityCollection = 'customers' | 'parcels' | 'users' | 'agencies' | 'vehicles';

export function formatMGA(amount: number): string {
  return `${Math.round(amount).toLocaleString('fr-FR')} Ar`;
}

export function formatDateTime(ts: unknown): string {
  if (!ts) return '—';
  let date: Date;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    date = (ts as { toDate: () => Date }).toDate();
  } else if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    date = new Date(ts);
  } else {
    return '—';
  }
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toInitials(fullName: string): string {
  return fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join(' ');
}

export function calculateTariffPrice(
  tariff: Tariff | undefined,
  weightKg: number,
  dimensionsStr: string,
  transportMode: TransportMode,
  fragile: boolean,
  declaredValueMGA: number
): number {
  const base = tariff?.basePriceMGA ?? 8000;
  const perKg = tariff?.pricePerKgMGA ?? 2500;
  const perVol = tariff?.pricePerVolumeM3MGA ?? 40000;
  const expressMult = tariff?.expressMultiplier ?? 1.45;
  const fragileFee = tariff?.fragileSurchargeMGA ?? 3000;
  const insuranceRate = tariff?.insuranceRatePercent ?? 1.5;
  const promoDiscount = tariff?.promoDiscountPercent ?? 0;

  let volumeM3 = 0;
  const parts = dimensionsStr.split(/[xX*×]/).map((n) => parseFloat(n.trim()));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n > 0)) {
    volumeM3 = (parts[0] * parts[1] * parts[2]) / 1_000_000;
  }

  let total = base + Math.max(0.5, weightKg) * perKg + volumeM3 * perVol;
  if (transportMode === 'express') {
    total *= expressMult;
  } else if (transportMode === 'fret') {
    total *= 0.85;
  }
  if (fragile) {
    total += fragileFee;
  }
  if (declaredValueMGA > 0) {
    total += (declaredValueMGA * insuranceRate) / 100;
  }
  if (promoDiscount > 0) {
    total *= 1 - promoDiscount / 100;
  }
  return Math.round(total / 500) * 500;
}
