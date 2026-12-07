import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ActivityLog,
  Agency,
  Customer,
  Dispute,
  PARCEL_STATUS_META,
  Parcel,
  ParcelEvent,
  ParcelStatus,
  PaymentMethod,
  PaymentStatus,
  PortalAccess,
  ScanMethod,
  Tariff,
  TrackingPublic,
  TrackingPublicEvent,
  TransportMode,
  UserProfile,
  UserRole,
  Vehicle,
  isStaffRole,
  toInitials,
} from '../types/logistics';

export const DEFAULT_AGENCIES: Omit<Agency, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'antananarivo',
    code: 'TNR',
    name: 'Antananarivo — Ambodivona',
    city: 'Antananarivo',
    corridorOrder: 1,
    address: 'Gare Routière Ambodivona, Box 14, Antananarivo 101',
    phone: '+261 34 11 220 01',
    openingHours: '06h30 – 18h30',
    openDays: 'Lun – Sam',
    managerName: 'Rakotoarisoa Hery',
    isActive: true,
  },
  {
    id: 'toamasina',
    code: 'TMM',
    name: 'Toamasina — Hub Portuaire',
    city: 'Toamasina',
    corridorOrder: 2,
    address: 'Boulevard Ratsimilaho, Mangarivotra, Toamasina 501',
    phone: '+261 34 11 220 02',
    openingHours: '06h00 – 19h00',
    openDays: 'Lun – Dim',
    managerName: 'Razafindrakoto Mamy',
    isActive: true,
  },
  {
    id: 'soanierana_ivongo',
    code: 'SIV',
    name: 'Soanierana-Ivongo — Relais Est',
    city: 'Soanierana-Ivongo',
    corridorOrder: 3,
    address: 'Embarcadère Nord, Soanierana-Ivongo',
    phone: '+261 34 11 220 03',
    openingHours: '07h00 – 17h30',
    openDays: 'Lun – Sam',
    managerName: 'Botoelina Jean',
    isActive: true,
  },
  {
    id: 'mananara_nord',
    code: 'MNR',
    name: 'Mananara Nord — Terminus',
    city: 'Mananara Nord',
    corridorOrder: 4,
    address: 'Avenue de l’Indépendance, Centre-Ville, Mananara Nord 511',
    phone: '+261 34 11 220 04',
    openingHours: '07h00 – 17h30',
    openDays: 'Lun – Sam',
    managerName: 'Zafimamy Nirina',
    isActive: true,
  },
];

export const DEFAULT_TARIFFS: Omit<Tariff, 'updatedAt'>[] = [
  {
    id: 'tnr-tmm',
    originAgencyId: 'antananarivo',
    destinationAgencyId: 'toamasina',
    label: 'Antananarivo → Toamasina',
    basePriceMGA: 6000,
    pricePerKgMGA: 1800,
    pricePerVolumeM3MGA: 30000,
    expressMultiplier: 1.4,
    fragileSurchargeMGA: 2500,
    insuranceRatePercent: 1.0,
    promoDiscountPercent: 0,
    estimatedHours: 10,
    isActive: true,
  },
  {
    id: 'tnr-siv',
    originAgencyId: 'antananarivo',
    destinationAgencyId: 'soanierana_ivongo',
    label: 'Antananarivo → Soanierana-Ivongo',
    basePriceMGA: 9500,
    pricePerKgMGA: 2800,
    pricePerVolumeM3MGA: 45000,
    expressMultiplier: 1.45,
    fragileSurchargeMGA: 3500,
    insuranceRatePercent: 1.5,
    promoDiscountPercent: 0,
    estimatedHours: 24,
    isActive: true,
  },
  {
    id: 'tnr-mnr',
    originAgencyId: 'antananarivo',
    destinationAgencyId: 'mananara_nord',
    label: 'Antananarivo → Mananara Nord (Corridor Complet)',
    basePriceMGA: 12000,
    pricePerKgMGA: 3800,
    pricePerVolumeM3MGA: 60000,
    expressMultiplier: 1.5,
    fragileSurchargeMGA: 5000,
    insuranceRatePercent: 2.0,
    promoDiscountPercent: 0,
    estimatedHours: 42,
    isActive: true,
  },
  {
    id: 'tmm-mnr',
    originAgencyId: 'toamasina',
    destinationAgencyId: 'mananara_nord',
    label: 'Toamasina → Mananara Nord (Direct)',
    basePriceMGA: 9000,
    pricePerKgMGA: 2900,
    pricePerVolumeM3MGA: 48000,
    expressMultiplier: 1.4,
    fragileSurchargeMGA: 4000,
    insuranceRatePercent: 1.5,
    promoDiscountPercent: 5,
    estimatedHours: 28,
    isActive: true,
  },
];

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function getTodayDateKey(now: Date = new Date()): string {
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

export async function allocateDailyTrackingCode(): Promise<string> {
  const dateKey = getTodayDateKey();
  const counterRef = doc(db, 'counters', dateKey);

  try {
    const nextSeq = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      if (!snap.exists()) {
        tx.set(counterRef, {
          dateKey,
          lastSeq: 1,
          updatedAt: serverTimestamp(),
        });
        return 1;
      }
      const current = Number(snap.data().lastSeq || 0);
      const next = current + 1;
      if (next > 5000) {
        throw new Error(`Limite journalière de 5000 colis atteinte pour le ${dateKey}.`);
      }
      tx.update(counterRef, {
        lastSeq: next,
        updatedAt: serverTimestamp(),
      });
      return next;
    });

    return `${dateKey}-${String(nextSeq).padStart(4, '0')}`;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `counters/${dateKey}`);
  }
}

// --- Portal Access (Special Agent / Admin Links) ---
export const DEFAULT_PORTAL_ACCESS: Array<Omit<PortalAccess, 'updatedAt'>> = [
  {
    id: 'agent-rn5',
    role: 'agent',
    label: 'Portail Spécial Agent',
    enabled: true,
  },
  {
    id: 'admin-rn5',
    role: 'admin',
    label: 'Portail Spécial Administration',
    enabled: true,
  },
];

export async function fetchPortalAccess(portalKey: string): Promise<PortalAccess | null> {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(portalKey)) return null;
  try {
    const snap = await getDoc(doc(db, 'portalAccess', portalKey));
    return snap.exists() ? (snap.data() as PortalAccess) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `portalAccess/${portalKey}`);
  }
}

export async function fetchPortalAccessList(): Promise<PortalAccess[]> {
  try {
    const snap = await getDocs(query(collection(db, 'portalAccess'), limit(20)));
    if (snap.empty) {
      return DEFAULT_PORTAL_ACCESS.map((p) => ({ ...p }));
    }
    return snap.docs.map((d) => d.data() as PortalAccess);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'portalAccess');
  }
}

export async function savePortalAccess(portal: Omit<PortalAccess, 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'portalAccess', portal.id), {
      ...portal,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `portalAccess/${portal.id}`);
  }
}

export async function ensureDefaultPortalAccess(): Promise<void> {
  try {
    for (const p of DEFAULT_PORTAL_ACCESS) {
      const ref = doc(db, 'portalAccess', p.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          ...p,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    console.error('Portal access bootstrap check:', error);
  }
}

// --- Public Tracking (Zero PII) ---
export async function fetchPublicTracking(
  trackingCode: string
): Promise<{ tracking: TrackingPublic | null; events: TrackingPublicEvent[] }> {
  const cleanCode = trackingCode.trim().toUpperCase();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(cleanCode)) {
    return { tracking: null, events: [] };
  }

  try {
    const docRef = doc(db, 'trackingPublic', cleanCode);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      return { tracking: null, events: [] };
    }
    const eventsQ = query(
      collection(db, 'trackingPublic', cleanCode, 'events'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    const eventsSnap = await getDocs(eventsQ);
    const events = eventsSnap.docs.map((d) => d.data() as TrackingPublicEvent);
    return { tracking: snap.data() as TrackingPublic, events };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `trackingPublic/${cleanCode}`);
  }
}

// --- Agencies & Tariffs ---
export async function fetchAgencies(): Promise<Agency[]> {
  try {
    const q = query(collection(db, 'agencies'), orderBy('corridorOrder', 'asc'), limit(30));
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_AGENCIES.map((a) => ({ ...a }));
    }
    return snap.docs.map((d) => d.data() as Agency);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'agencies');
  }
}

export async function saveAgency(agency: Omit<Agency, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  try {
    const ref = doc(db, 'agencies', agency.id);
    const payload = {
      id: agency.id,
      code: agency.code.trim().toUpperCase(),
      name: agency.name.trim(),
      city: agency.city.trim(),
      corridorOrder: Math.min(20, Math.max(1, Math.round(Number(agency.corridorOrder) || 1))),
      address: (agency.address || '').trim(),
      phone: (agency.phone || '').trim(),
      openingHours: (agency.openingHours || '07h00 – 17h30').trim(),
      openDays: (agency.openDays || 'Lun – Sam').trim(),
      managerName: (agency.managerName || '').trim(),
      ...(agency.managerUid ? { managerUid: agency.managerUid } : {}),
      isActive: Boolean(agency.isActive),
      isBlocked: Boolean(agency.isBlocked),
      blockReason: agency.isBlocked ? (agency.blockReason || '').trim() : '',
    };

    if (isNew) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        await setDoc(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `agencies/${agency.id}`);
  }
}

export async function deleteAgency(agencyId: string): Promise<void> {
  try {
    const ref = doc(db, 'agencies', agencyId);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `agencies/${agencyId}`);
  }
}

export async function fetchTariffs(): Promise<Tariff[]> {
  try {
    const q = query(collection(db, 'tariffs'), limit(40));
    const snap = await getDocs(q);
    if (snap.empty) {
      return DEFAULT_TARIFFS.map((t) => ({ ...t }));
    }
    return snap.docs.map((d) => d.data() as Tariff);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tariffs');
  }
}

export async function saveTariff(tariff: Omit<Tariff, 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'tariffs', tariff.id), {
      ...tariff,
      basePriceMGA: Math.max(0, Number(tariff.basePriceMGA) || 0),
      pricePerKgMGA: Math.max(0, Number(tariff.pricePerKgMGA) || 0),
      pricePerVolumeM3MGA: Math.max(0, Number(tariff.pricePerVolumeM3MGA) || 0),
      expressMultiplier: Math.max(1, Number(tariff.expressMultiplier) || 1),
      fragileSurchargeMGA: Math.max(0, Number(tariff.fragileSurchargeMGA) || 0),
      insuranceRatePercent: Math.max(0, Number(tariff.insuranceRatePercent) || 0),
      promoDiscountPercent: Math.min(90, Math.max(0, Number(tariff.promoDiscountPercent) || 0)),
      estimatedHours: Math.max(1, Math.round(Number(tariff.estimatedHours) || 24)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tariffs/${tariff.id}`);
  }
}

export async function deleteTariff(tariffId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tariffs', tariffId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tariffs/${tariffId}`);
  }
}

// --- Vehicles ---
export async function fetchVehicles(): Promise<Vehicle[]> {
  try {
    const q = query(collection(db, 'vehicles'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Vehicle);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'vehicles');
  }
}

export async function saveVehicle(vehicle: Omit<Vehicle, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  try {
    const ref = doc(db, 'vehicles', vehicle.id);
    const payload = {
      id: vehicle.id,
      plateNumber: vehicle.plateNumber.trim().toUpperCase(),
      model: (vehicle.model || '').trim(),
      type: vehicle.type,
      capacityKg: Math.max(1, Number(vehicle.capacityKg) || 100),
      ...(vehicle.driverUid ? { driverUid: vehicle.driverUid } : {}),
      driverName: (vehicle.driverName || '').trim(),
      driverPhone: (vehicle.driverPhone || '').trim(),
      ...(vehicle.currentAgencyId ? { currentAgencyId: vehicle.currentAgencyId } : {}),
      ...(vehicle.nextAgencyId ? { nextAgencyId: vehicle.nextAgencyId } : {}),
      status: vehicle.status,
      gpsDeviceId: (vehicle.gpsDeviceId || '').trim(),
      isActive: vehicle.isActive !== false,
    };
    if (isNew) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `vehicles/${vehicle.id}`);
  }
}

export async function deleteVehicle(vehicleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'vehicles', vehicleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `vehicles/${vehicleId}`);
  }
}

// --- Customers ---
export async function fetchCustomers(): Promise<Customer[]> {
  try {
    const q = query(collection(db, 'customers'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Customer);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'customers');
  }
}

export async function saveCustomer(customer: Omit<Customer, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  try {
    const ref = doc(db, 'customers', customer.id);
    if (isNew) {
      await setDoc(ref, {
        ...customer,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...customer,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `customers/${customer.id}`);
  }
}

export async function deleteCustomer(customerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'customers', customerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `customers/${customerId}`);
  }
}

// --- Users / Agents ---
export async function fetchUsers(): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function createUserProfileAdmin(
  input: Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const uid = makeId('USR');
  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      email: input.email.trim(),
      displayName: input.displayName.trim(),
      phone: input.phone?.trim() || '',
      role: input.role,
      agencyId: input.agencyId || '',
      agencyName: input.agencyName || '',
      status: input.status || 'active',
      pinCode: input.pinCode?.trim() || '',
      badgeNumber: input.badgeNumber?.trim() || '',
      jobTitle: input.jobTitle?.trim() || '',
      address: input.address?.trim() || '',
      notes: input.notes?.trim() || '',
      lastDevice: input.lastDevice || 'Créé par Admin',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return uid;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
  }
}

export async function updateUserProfileAdmin(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      | 'role'
      | 'agencyId'
      | 'agencyName'
      | 'status'
      | 'phone'
      | 'pinCode'
      | 'displayName'
      | 'email'
      | 'badgeNumber'
      | 'jobTitle'
      | 'address'
      | 'notes'
    >
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function deleteUserProfileAdmin(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// --- Parcels ---
export async function fetchParcels(role: UserRole, uid: string): Promise<Parcel[]> {
  try {
    const parcelsRef = collection(db, 'parcels');
    const q = isStaffRole(role)
      ? query(parcelsRef, orderBy('createdAt', 'desc'), limit(100))
      : query(parcelsRef, where('createdByUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Parcel);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'parcels');
  }
}

export async function fetchParcelByCode(trackingCode: string): Promise<Parcel | null> {
  const cleanCode = trackingCode.trim().toUpperCase();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(cleanCode)) return null;
  try {
    const snap = await getDoc(doc(db, 'parcels', cleanCode));
    return snap.exists() ? (snap.data() as Parcel) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `parcels/${cleanCode}`);
  }
}

export async function fetchParcelEvents(trackingCode: string): Promise<ParcelEvent[]> {
  try {
    const q = query(
      collection(db, 'parcels', trackingCode, 'events'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ParcelEvent);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `parcels/${trackingCode}/events`);
  }
}

export interface CreateParcelInput {
  originAgency: Agency;
  destinationAgency: Agency;
  senderName: string;
  senderPhone: string;
  recipientName: string;
  recipientPhone: string;
  deliveryAddress: string;
  pickupPoint: string;
  contentDescription: string;
  parcelCount: number;
  weightKg: number;
  dimensions: string;
  declaredValueMGA: number;
  fragile: boolean;
  transportMode: TransportMode;
  priceMGA: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  assignedVehicleId?: string;
  assignedVehiclePlate?: string;
  parcelPhotoDataUrl?: string;
  internalComments?: string;
}

export async function createParcel(
  input: CreateParcelInput,
  actor: { uid: string; displayName: string; role: UserRole; deviceInfo?: string }
): Promise<Parcel> {
  const trackingCode = await allocateDailyTrackingCode();
  const receiptNumber = `REC-${trackingCode}`;
  const status: ParcelStatus = 'enregistre';
  const statusMeta = PARCEL_STATUS_META[status];
  const eventId = makeId('EVT');
  const logId = makeId('LOG');

  const parcelDoc: Parcel = {
    trackingCode,
    originAgencyId: input.originAgency.id,
    originAgencyName: input.originAgency.name,
    destinationAgencyId: input.destinationAgency.id,
    destinationAgencyName: input.destinationAgency.name,
    currentAgencyId: input.originAgency.id,
    currentAgencyName: input.originAgency.name,
    senderName: input.senderName.trim(),
    senderPhone: input.senderPhone.trim(),
    recipientName: input.recipientName.trim(),
    recipientPhone: input.recipientPhone.trim(),
    deliveryAddress: input.deliveryAddress.trim(),
    pickupPoint: input.pickupPoint.trim(),
    contentDescription: input.contentDescription.trim(),
    parcelCount: Math.max(1, Math.round(input.parcelCount)),
    weightKg: Math.max(0.1, Number(input.weightKg)),
    dimensions: input.dimensions.trim(),
    declaredValueMGA: Math.max(0, Number(input.declaredValueMGA || 0)),
    fragile: input.fragile,
    transportMode: input.transportMode,
    priceMGA: Math.max(0, Math.round(input.priceMGA)),
    paymentMethod: input.paymentMethod,
    paymentStatus: isStaffRole(actor.role) ? input.paymentStatus : 'non_paye',
    receiptNumber,
    status,
    assignedAgentUid: actor.uid,
    assignedAgentName: actor.displayName,
    assignedVehicleId: input.assignedVehicleId || '',
    assignedVehiclePlate: input.assignedVehiclePlate || '',
    parcelPhotoDataUrl: input.parcelPhotoDataUrl || '',
    internalComments: input.internalComments || '',
    disputeStatus: 'aucun',
    isArchived: false,
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const eventDoc: ParcelEvent = {
    id: eventId,
    trackingCode,
    previousStatus: '',
    newStatus: status,
    statusLabel: statusMeta.label,
    agencyId: input.originAgency.id,
    agencyName: input.originAgency.name,
    checkpointName: input.originAgency.name,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    vehicleId: input.assignedVehicleId || '',
    vehiclePlate: input.assignedVehiclePlate || '',
    scanMethod: 'creation',
    note: `Enregistrement initial (${input.parcelCount} colis, ${input.weightKg} kg)`,
    deviceInfo: actor.deviceInfo || 'Web App',
    createdAt: serverTimestamp(),
  };

  const trackingPublicDoc: TrackingPublic = {
    trackingCode,
    status,
    statusLabel: statusMeta.label,
    originCity: input.originAgency.city,
    destinationCity: input.destinationAgency.city,
    currentCheckpoint: input.originAgency.name,
    corridorProgress: statusMeta.progress,
    parcelCount: parcelDoc.parcelCount,
    weightKg: parcelDoc.weightKg,
    transportMode: parcelDoc.transportMode,
    fragile: parcelDoc.fragile,
    recipientInitials: toInitials(parcelDoc.recipientName),
    paymentStatus: parcelDoc.paymentStatus,
    hasDeliveryProof: false,
    estimatedArrivalText:
      input.transportMode === 'express' ? 'Sous 18 à 24 heures' : 'Sous 24 à 48 heures',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const publicEventDoc: TrackingPublicEvent = {
    id: eventId,
    status,
    statusLabel: statusMeta.label,
    checkpointName: input.originAgency.name,
    note: `Colis pris en charge au guichet ${input.originAgency.city}`,
    createdAt: serverTimestamp(),
  };

  const logDoc: ActivityLog = {
    id: logId,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: `Création colis ${trackingCode}`,
    targetCode: trackingCode,
    agencyId: input.originAgency.id,
    deviceInfo: actor.deviceInfo || 'Web App',
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'parcels', trackingCode), parcelDoc);
    batch.set(doc(db, 'parcels', trackingCode, 'events', eventId), eventDoc);
    batch.set(doc(db, 'trackingPublic', trackingCode), trackingPublicDoc);
    batch.set(doc(db, 'trackingPublic', trackingCode, 'events', eventId), publicEventDoc);
    batch.set(doc(db, 'activityLogs', logId), logDoc);
    await batch.commit();
    return parcelDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `parcels/${trackingCode}`);
  }
}

export async function updateParcelDetailsAdmin(
  existingParcel: Parcel,
  input: CreateParcelInput,
  actor: { uid: string; displayName: string; role: UserRole }
): Promise<void> {
  const eventId = makeId('EVT');
  const logId = makeId('LOG');
  const statusMeta = PARCEL_STATUS_META[existingParcel.status];

  const parcelUpdates: Record<string, unknown> = {
    originAgencyId: input.originAgency.id,
    originAgencyName: input.originAgency.name,
    destinationAgencyId: input.destinationAgency.id,
    destinationAgencyName: input.destinationAgency.name,
    senderName: input.senderName.trim(),
    senderPhone: input.senderPhone.trim(),
    recipientName: input.recipientName.trim(),
    recipientPhone: input.recipientPhone.trim(),
    deliveryAddress: input.deliveryAddress.trim(),
    pickupPoint: input.pickupPoint.trim(),
    contentDescription: input.contentDescription.trim(),
    parcelCount: Math.max(1, Math.round(input.parcelCount)),
    weightKg: Math.max(0.1, Number(input.weightKg)),
    dimensions: input.dimensions.trim(),
    declaredValueMGA: Math.max(0, Number(input.declaredValueMGA || 0)),
    fragile: input.fragile,
    transportMode: input.transportMode,
    priceMGA: Math.max(0, Math.round(input.priceMGA)),
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentStatus,
    assignedVehicleId: input.assignedVehicleId || '',
    assignedVehiclePlate: input.assignedVehiclePlate || '',
    internalComments: input.internalComments || '',
    updatedAt: serverTimestamp(),
  };

  if (input.parcelPhotoDataUrl) {
    parcelUpdates.parcelPhotoDataUrl = input.parcelPhotoDataUrl;
  }

  const publicUpdates: Record<string, unknown> = {
    originCity: input.originAgency.city,
    destinationCity: input.destinationAgency.city,
    parcelCount: Math.max(1, Math.round(input.parcelCount)),
    weightKg: Math.max(0.1, Number(input.weightKg)),
    transportMode: input.transportMode,
    fragile: input.fragile,
    recipientInitials: toInitials(input.recipientName),
    paymentStatus: input.paymentStatus,
    updatedAt: serverTimestamp(),
  };

  const eventDoc: ParcelEvent = {
    id: eventId,
    trackingCode: existingParcel.trackingCode,
    previousStatus: existingParcel.status,
    newStatus: existingParcel.status,
    statusLabel: statusMeta.label,
    agencyId: existingParcel.currentAgencyId || input.originAgency.id,
    agencyName: existingParcel.currentAgencyName || input.originAgency.name,
    checkpointName: existingParcel.currentAgencyName || input.originAgency.name,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    vehicleId: input.assignedVehicleId || '',
    vehiclePlate: input.assignedVehiclePlate || '',
    scanMethod: 'admin_override',
    note: 'Modification fiche colis par administration',
    deviceInfo: 'Console Admin',
    createdAt: serverTimestamp(),
  };

  const logDoc: ActivityLog = {
    id: logId,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: `Modification fiche ${existingParcel.trackingCode}`,
    targetCode: existingParcel.trackingCode,
    deviceInfo: 'Console Admin',
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'parcels', existingParcel.trackingCode), parcelUpdates);
    batch.set(doc(db, 'parcels', existingParcel.trackingCode, 'events', eventId), eventDoc);
    batch.update(doc(db, 'trackingPublic', existingParcel.trackingCode), publicUpdates);
    batch.set(doc(db, 'activityLogs', logId), logDoc);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `parcels/${existingParcel.trackingCode}`);
  }
}

export async function updateParcelCheckpoint(
  parcel: Parcel,
  newStatus: ParcelStatus,
  agency: { id: string; name: string; city: string },
  actor: { uid: string; displayName: string; role: UserRole; deviceInfo?: string },
  options: {
    scanMethod: ScanMethod;
    note?: string;
    justification?: string;
    vehicleId?: string;
    vehiclePlate?: string;
    deliveryPhotoDataUrl?: string;
    recipientSignatureDataUrl?: string;
    paymentStatus?: PaymentStatus;
  }
): Promise<void> {
  const statusMeta = PARCEL_STATUS_META[newStatus];
  const eventId = makeId('EVT');
  const logId = makeId('LOG');

  const parcelUpdates: Record<string, unknown> = {
    status: newStatus,
    currentAgencyId: agency.id,
    currentAgencyName: agency.name,
    assignedAgentUid: actor.uid,
    assignedAgentName: actor.displayName,
    updatedAt: serverTimestamp(),
  };

  if (options.vehicleId !== undefined) {
    parcelUpdates.assignedVehicleId = options.vehicleId;
    parcelUpdates.assignedVehiclePlate = options.vehiclePlate || '';
  }
  if (options.deliveryPhotoDataUrl) {
    parcelUpdates.deliveryPhotoDataUrl = options.deliveryPhotoDataUrl;
  }
  if (options.recipientSignatureDataUrl) {
    parcelUpdates.recipientSignatureDataUrl = options.recipientSignatureDataUrl;
  }
  if (options.paymentStatus) {
    parcelUpdates.paymentStatus = options.paymentStatus;
  }

  const publicUpdates: Record<string, unknown> = {
    status: newStatus,
    statusLabel: statusMeta.label,
    currentCheckpoint: agency.name,
    corridorProgress: statusMeta.progress,
    hasDeliveryProof: Boolean(options.deliveryPhotoDataUrl || parcel.deliveryPhotoDataUrl),
    updatedAt: serverTimestamp(),
  };
  if (options.paymentStatus) {
    publicUpdates.paymentStatus = options.paymentStatus;
  }

  const eventDoc: ParcelEvent = {
    id: eventId,
    trackingCode: parcel.trackingCode,
    previousStatus: parcel.status,
    newStatus,
    statusLabel: statusMeta.label,
    agencyId: agency.id,
    agencyName: agency.name,
    checkpointName: agency.name,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    vehicleId: options.vehicleId || parcel.assignedVehicleId || '',
    vehiclePlate: options.vehiclePlate || parcel.assignedVehiclePlate || '',
    scanMethod: options.scanMethod,
    justification: options.justification || '',
    note: options.note || statusMeta.label,
    deviceInfo: actor.deviceInfo || 'Mobile Agent',
    createdAt: serverTimestamp(),
  };

  const publicEventDoc: TrackingPublicEvent = {
    id: eventId,
    status: newStatus,
    statusLabel: statusMeta.label,
    checkpointName: agency.name,
    note: options.note || `${statusMeta.label} (${agency.city})`,
    createdAt: serverTimestamp(),
  };

  const logDoc: ActivityLog = {
    id: logId,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: `Scan ${options.scanMethod.toUpperCase()} -> ${statusMeta.shortLabel}`,
    targetCode: parcel.trackingCode,
    agencyId: agency.id,
    deviceInfo: actor.deviceInfo || 'Mobile Agent',
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'parcels', parcel.trackingCode), parcelUpdates);
    batch.set(doc(db, 'parcels', parcel.trackingCode, 'events', eventId), eventDoc);
    batch.update(doc(db, 'trackingPublic', parcel.trackingCode), publicUpdates);
    batch.set(doc(db, 'trackingPublic', parcel.trackingCode, 'events', eventId), publicEventDoc);
    batch.set(doc(db, 'activityLogs', logId), logDoc);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `parcels/${parcel.trackingCode}`);
  }
}

export async function archiveOrDeleteParcel(
  trackingCode: string,
  action: 'archive' | 'delete',
  actor: { uid: string; displayName: string; role: UserRole }
): Promise<void> {
  try {
    if (action === 'archive') {
      await updateDoc(doc(db, 'parcels', trackingCode), {
        isArchived: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(db, 'parcels', trackingCode));
      await deleteDoc(doc(db, 'trackingPublic', trackingCode));
    }
    const logId = makeId('LOG');
    await setDoc(doc(db, 'activityLogs', logId), {
      id: logId,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: action === 'archive' ? `Archivage colis ${trackingCode}` : `Suppression définitive ${trackingCode}`,
      targetCode: trackingCode,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `parcels/${trackingCode}`);
  }
}

// --- Disputes ---
export async function fetchDisputes(isStaff: boolean, uid: string): Promise<Dispute[]> {
  try {
    const col = collection(db, 'disputes');
    const q = isStaff
      ? query(col, orderBy('createdAt', 'desc'), limit(50))
      : query(col, where('reporterUid', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Dispute);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'disputes');
  }
}

export async function createDispute(
  input: { trackingCode: string; reporterName: string; reporterPhone: string; reason: string; description: string },
  uid: string
): Promise<void> {
  const id = makeId('LIT');
  try {
    await setDoc(doc(db, 'disputes', id), {
      id,
      trackingCode: input.trackingCode.trim().toUpperCase(),
      reporterUid: uid,
      reporterName: input.reporterName.trim(),
      reporterPhone: input.reporterPhone.trim(),
      reason: input.reason.trim(),
      description: input.description.trim(),
      status: 'ouvert',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `disputes/${id}`);
  }
}

export async function updateDisputeStatus(
  id: string,
  status: Dispute['status'],
  resolutionNote: string,
  resolvedByUid: string,
  resolvedByName?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'disputes', id), {
      status,
      resolutionNote: resolutionNote.trim(),
      resolvedByUid,
      ...(resolvedByName ? { resolvedByName: resolvedByName.trim() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `disputes/${id}`);
  }
}

// --- Activity Logs ---
export async function fetchActivityLogs(): Promise<ActivityLog[]> {
  try {
    const q = query(collection(db, 'activityLogs'), orderBy('createdAt', 'desc'), limit(80));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ActivityLog);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'activityLogs');
  }
}

// --- Explicit Admin Demo Seed (<= 10 parcels + 4 agencies + 4 tariffs + 3 vehicles + 3 customers) ---
export async function seedCorridorDemoData(actor: {
  uid: string;
  displayName: string;
  role: UserRole;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    const dateKey = getTodayDateKey();

    const [
      existingAgencySnaps,
      existingVehSnaps,
      existingCustSnaps,
      counterSnap,
    ] = await Promise.all([
      Promise.all(DEFAULT_AGENCIES.map((a) => getDoc(doc(db, 'agencies', a.id)))),
      Promise.all(['VEH-TNR-01', 'VEH-TNR-02', 'VEH-MNR-03'].map((id) => getDoc(doc(db, 'vehicles', id)))),
      Promise.all(['CLI-001', 'CLI-002', 'CLI-003'].map((id) => getDoc(doc(db, 'customers', id)))),
      getDoc(doc(db, 'counters', dateKey)),
    ]);

    DEFAULT_AGENCIES.forEach((agency, idx) => {
      if (!existingAgencySnaps[idx].exists()) {
        batch.set(doc(db, 'agencies', agency.id), {
          ...agency,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    for (const tariff of DEFAULT_TARIFFS) {
      batch.set(doc(db, 'tariffs', tariff.id), {
        ...tariff,
        updatedAt: serverTimestamp(),
      });
    }

    const demoVehicles: Omit<Vehicle, 'createdAt' | 'updatedAt'>[] = [
      {
        id: 'VEH-TNR-01',
        plateNumber: '4821 TAB',
        model: 'Mercedes Sprinter 516 CDI',
        type: 'fourgon',
        capacityKg: 2500,
        driverName: 'Andrianina Jean-Claude',
        driverPhone: '+261 34 55 102 11',
        currentAgencyId: 'toamasina',
        nextAgencyId: 'mananara_nord',
        status: 'in_transit',
        gpsDeviceId: 'GPS-TC-001',
      },
      {
        id: 'VEH-TNR-02',
        plateNumber: '9104 TAD',
        model: 'Isuzu NPR 4x4',
        type: 'camion',
        capacityKg: 5500,
        driverName: 'Ravelojaona Tahina',
        driverPhone: '+261 34 55 102 22',
        currentAgencyId: 'antananarivo',
        nextAgencyId: 'toamasina',
        status: 'at_agency',
        gpsDeviceId: 'GPS-TC-002',
      },
      {
        id: 'VEH-MNR-03',
        plateNumber: '1150 MNR',
        model: 'Yamaha XT125 Livraison',
        type: 'moto',
        capacityKg: 80,
        driverName: 'Totozafy Clément',
        driverPhone: '+261 34 55 102 33',
        currentAgencyId: 'mananara_nord',
        nextAgencyId: 'mananara_nord',
        status: 'at_agency',
      },
    ];

    demoVehicles.forEach((veh, idx) => {
      if (!existingVehSnaps[idx].exists()) {
        batch.set(doc(db, 'vehicles', veh.id), {
          ...veh,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    const demoCustomers: Omit<Customer, 'createdAt' | 'updatedAt'>[] = [
      {
        id: 'CLI-001',
        fullName: 'Rasoa Vololona',
        phone: '+261 34 12 450 88',
        email: 'rasoa.vololona@example.mg',
        address: 'Analakely, Antananarivo 101',
        totalParcels: 14,
        isBlocked: false,
        notes: 'Expéditrice régulière fournitures scolaires & pièces auto.',
      },
      {
        id: 'CLI-002',
        fullName: 'Bezahia Augustin',
        phone: '+261 32 78 301 19',
        address: 'Quartier Antanambe, Mananara Nord 511',
        totalParcels: 9,
        isBlocked: false,
        notes: 'Commerçant quincaillerie Mananara.',
      },
      {
        id: 'CLI-003',
        fullName: 'Raharison Fetra',
        phone: '+261 33 90 112 45',
        address: 'Tanambao V, Toamasina 501',
        totalParcels: 5,
        isBlocked: false,
      },
    ];

    demoCustomers.forEach((cli, idx) => {
      if (!existingCustSnaps[idx].exists()) {
        batch.set(doc(db, 'customers', cli.id), {
          ...cli,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    for (const pAccess of DEFAULT_PORTAL_ACCESS) {
      batch.set(doc(db, 'portalAccess', pAccess.id), {
        ...pAccess,
        updatedAt: serverTimestamp(),
      });
    }

    const currentCounterSeq = counterSnap.exists() ? Number(counterSnap.data().lastSeq || 0) : 0;
    const nextCounterSeq = Math.min(5000, Math.max(5, currentCounterSeq));
    batch.set(doc(db, 'counters', dateKey), {
      dateKey,
      lastSeq: nextCounterSeq,
      updatedAt: serverTimestamp(),
    });

    const demoParcels: Array<{
      code: string;
      status: ParcelStatus;
      origin: string;
      originName: string;
      originCity: string;
      dest: string;
      destName: string;
      destCity: string;
      currentId: string;
      currentName: string;
      sender: string;
      senderPhone: string;
      recipient: string;
      recipientPhone: string;
      content: string;
      weight: number;
      price: number;
      mode: TransportMode;
      payMethod: PaymentMethod;
      payStatus: PaymentStatus;
      fragile: boolean;
      vehicleId?: string;
      vehiclePlate?: string;
    }> = [
      {
        code: `${dateKey}-0001`,
        status: 'en_route_mananara',
        origin: 'antananarivo',
        originName: 'Antananarivo — Ambodivona',
        originCity: 'Antananarivo',
        dest: 'mananara_nord',
        destName: 'Mananara Nord — Terminus',
        destCity: 'Mananara Nord',
        currentId: 'soanierana_ivongo',
        currentName: 'Soanierana-Ivongo — Relais Est',
        sender: 'Rasoa Vololona',
        senderPhone: '+261 34 12 450 88',
        recipient: 'Bezahia Augustin',
        recipientPhone: '+261 32 78 301 19',
        content: 'Pièces détachées moteur & outillage',
        weight: 14.5,
        price: 67000,
        mode: 'standard',
        payMethod: 'mvola',
        payStatus: 'paye',
        fragile: false,
        vehicleId: 'VEH-TNR-01',
        vehiclePlate: '4821 TAB',
      },
      {
        code: `${dateKey}-0002`,
        status: 'arrive_toamasina',
        origin: 'antananarivo',
        originName: 'Antananarivo — Ambodivona',
        originCity: 'Antananarivo',
        dest: 'mananara_nord',
        destName: 'Mananara Nord — Terminus',
        destCity: 'Mananara Nord',
        currentId: 'toamasina',
        currentName: 'Toamasina — Hub Portuaire',
        sender: 'Pharmacie Centrale Tana',
        senderPhone: '+261 34 80 112 00',
        recipient: 'CSB II Mananara',
        recipientPhone: '+261 32 41 908 12',
        content: 'Cartons matériel médical stérile',
        weight: 8.0,
        price: 68500,
        mode: 'express',
        payMethod: 'orange_money',
        payStatus: 'paye',
        fragile: true,
        vehicleId: 'VEH-TNR-01',
        vehiclePlate: '4821 TAB',
      },
      {
        code: `${dateKey}-0003`,
        status: 'livre',
        origin: 'antananarivo',
        originName: 'Antananarivo — Ambodivona',
        originCity: 'Antananarivo',
        dest: 'toamasina',
        destName: 'Toamasina — Hub Portuaire',
        destCity: 'Toamasina',
        currentId: 'toamasina',
        currentName: 'Toamasina — Hub Portuaire',
        sender: 'Raharison Fetra',
        senderPhone: '+261 33 90 112 45',
        recipient: 'Razanamasy Claire',
        recipientPhone: '+261 34 62 331 09',
        content: 'Ordinateur portable & imprimante',
        weight: 5.2,
        price: 22000,
        mode: 'express',
        payMethod: 'especes',
        payStatus: 'paye',
        fragile: true,
        vehicleId: 'VEH-TNR-02',
        vehiclePlate: '9104 TAD',
      },
      {
        code: `${dateKey}-0004`,
        status: 'en_attente_depart',
        origin: 'antananarivo',
        originName: 'Antananarivo — Ambodivona',
        originCity: 'Antananarivo',
        dest: 'mananara_nord',
        destName: 'Mananara Nord — Terminus',
        destCity: 'Mananara Nord',
        currentId: 'antananarivo',
        currentName: 'Antananarivo — Ambodivona',
        sender: 'Andriatsitohaina Solo',
        senderPhone: '+261 34 22 908 44',
        recipient: 'Jaovita Sylvain',
        recipientPhone: '+261 32 50 778 21',
        content: '2 sacs fournitures scolaires & livres',
        weight: 22.0,
        price: 95500,
        mode: 'standard',
        payMethod: 'a_la_livraison',
        payStatus: 'non_paye',
        fragile: false,
        vehicleId: 'VEH-TNR-02',
        vehiclePlate: '9104 TAD',
      },
      {
        code: `${dateKey}-0005`,
        status: 'en_retard',
        origin: 'toamasina',
        originName: 'Toamasina — Hub Portuaire',
        originCity: 'Toamasina',
        dest: 'mananara_nord',
        destName: 'Mananara Nord — Terminus',
        destCity: 'Mananara Nord',
        currentId: 'soanierana_ivongo',
        currentName: 'Soanierana-Ivongo — Relais Est',
        sender: 'Quincaillerie Est',
        senderPhone: '+261 34 71 220 90',
        recipient: 'Bezahia Augustin',
        recipientPhone: '+261 32 78 301 19',
        content: 'Panneaux solaires & batterie gel 100Ah',
        weight: 34.0,
        price: 112000,
        mode: 'fret',
        payMethod: 'mvola',
        payStatus: 'partiel',
        fragile: true,
        vehicleId: 'VEH-TNR-01',
        vehiclePlate: '4821 TAB',
      },
    ];

    const existingParcelSnaps = await Promise.all(
      demoParcels.map((p) => getDoc(doc(db, 'parcels', p.code)))
    );

    demoParcels.forEach((p, idx) => {
      if (existingParcelSnaps[idx].exists()) {
        return;
      }
      const meta = PARCEL_STATUS_META[p.status];
      const evtId = makeId('EVT');

      batch.set(doc(db, 'parcels', p.code), {
        trackingCode: p.code,
        originAgencyId: p.origin,
        originAgencyName: p.originName,
        destinationAgencyId: p.dest,
        destinationAgencyName: p.destName,
        currentAgencyId: p.currentId,
        currentAgencyName: p.currentName,
        senderName: p.sender,
        senderPhone: p.senderPhone,
        recipientName: p.recipient,
        recipientPhone: p.recipientPhone,
        deliveryAddress: `Retrait / Livraison ${p.destCity}`,
        pickupPoint: p.destName,
        contentDescription: p.content,
        parcelCount: 1,
        weightKg: p.weight,
        dimensions: '45x35x30 cm',
        declaredValueMGA: p.price * 5,
        fragile: p.fragile,
        transportMode: p.mode,
        priceMGA: p.price,
        paymentMethod: p.payMethod,
        paymentStatus: p.payStatus,
        receiptNumber: `REC-${p.code.slice(-4)}`,
        status: p.status,
        assignedAgentUid: actor.uid,
        assignedAgentName: actor.displayName,
        assignedVehicleId: p.vehicleId || '',
        assignedVehiclePlate: p.vehiclePlate || '',
        internalComments: 'Lot initial corridor Est.',
        disputeStatus: 'aucun',
        isArchived: false,
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'parcels', p.code, 'events', evtId), {
        id: evtId,
        trackingCode: p.code,
        previousStatus: 'enregistre',
        newStatus: p.status,
        statusLabel: meta.label,
        agencyId: p.currentId,
        agencyName: p.currentName,
        checkpointName: p.currentName,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        vehicleId: p.vehicleId || '',
        vehiclePlate: p.vehiclePlate || '',
        scanMethod: 'qr',
        note: `Pointage corridor : ${meta.label}`,
        deviceInfo: 'Console Initialisation',
        createdAt: serverTimestamp(),
      });

      batch.set(doc(db, 'trackingPublic', p.code), {
        trackingCode: p.code,
        status: p.status,
        statusLabel: meta.label,
        originCity: p.originCity,
        destinationCity: p.destCity,
        currentCheckpoint: p.currentName,
        corridorProgress: meta.progress,
        parcelCount: 1,
        weightKg: p.weight,
        transportMode: p.mode,
        fragile: p.fragile,
        recipientInitials: toInitials(p.recipient),
        paymentStatus: p.payStatus,
        hasDeliveryProof: p.status === 'livre',
        estimatedArrivalText: p.status === 'livre' ? 'Livré' : '24 à 48h selon état du trajet',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'trackingPublic', p.code, 'events', evtId), {
        id: evtId,
        status: p.status,
        statusLabel: meta.label,
        checkpointName: p.currentName,
        note: `Étape enregistrée à ${p.currentName}`,
        createdAt: serverTimestamp(),
      });
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seedCorridorDemoData');
  }
}
