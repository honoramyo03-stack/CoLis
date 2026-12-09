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
  Checkpoint,
  Customer,
  Dispute,
  EntityPhoto,
  PARCEL_STATUS_META,
  Parcel,
  ParcelEvent,
  ParcelStatus,
  PaymentMethod,
  PaymentStatus,
  PhotoEntityCollection,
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
  photoCount?: number;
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
    ...(typeof input.photoCount === 'number' && input.photoCount > 0 ? { photoCount: input.photoCount } : {}),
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

// --- Dynamic Corridor Checkpoints (Public Tracking Map + Admin Control) ---
export async function fetchCheckpoints(): Promise<Checkpoint[]> {
  try {
    const q = query(collection(db, 'checkpoints'), orderBy('order', 'asc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Checkpoint);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'checkpoints');
  }
}

export async function saveCheckpoint(
  cp: Omit<Checkpoint, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  try {
    const ref = doc(db, 'checkpoints', cp.id);
    const payload = {
      id: cp.id,
      name: cp.name.trim(),
      city: cp.city.trim(),
      subtitle: (cp.subtitle || '').trim(),
      order: Math.min(50, Math.max(1, Math.round(Number(cp.order) || 1))),
      ...(cp.agencyId ? { agencyId: cp.agencyId } : {}),
      isActive: Boolean(cp.isActive),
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
    handleFirestoreError(error, OperationType.WRITE, `checkpoints/${cp.id}`);
  }
}

export async function deleteCheckpoint(checkpointId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'checkpoints', checkpointId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `checkpoints/${checkpointId}`);
  }
}

// --- Unlimited Entity Photos Subcollection ---
export async function fetchEntityPhotos(
  col: PhotoEntityCollection,
  entityId: string
): Promise<EntityPhoto[]> {
  if (!entityId) return [];
  try {
    const q = query(
      collection(db, col, entityId, 'photos'),
      orderBy('createdAt', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as EntityPhoto);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${col}/${entityId}/photos`);
  }
}

export async function syncEntityPhotos(
  col: PhotoEntityCollection,
  entityId: string,
  uploadedByUid: string,
  newPhotos: Array<{ dataUrl: string; fileName?: string }>,
  removedPhotoIds: string[]
): Promise<number> {
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const rmId of removedPhotoIds) {
      if (!rmId) continue;
      ops.push((batch) => {
        batch.delete(doc(db, col, entityId, 'photos', rmId));
      });
    }

    for (const item of newPhotos) {
      if (!item.dataUrl) continue;
      const photoId = makeId('PHT');
      ops.push((batch) => {
        batch.set(doc(db, col, entityId, 'photos', photoId), {
          id: photoId,
          dataUrl: item.dataUrl,
          fileName: (item.fileName || 'photo.jpg').slice(0, 160),
          uploadedByUid,
          createdAt: serverTimestamp(),
        });
      });
    }

    const CHUNK = 200;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      ops.slice(i, i + CHUNK).forEach((fn) => fn(batch));
      await batch.commit();
    }

    const finalSnap = await getDocs(query(collection(db, col, entityId, 'photos'), limit(500)));
    const count = finalSnap.size;
    try {
      await updateDoc(doc(db, col, entityId), {
        photoCount: count,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-admin creators (e.g. clients on parcel creation) set initial photoCount at creation time
    }
    return count;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${col}/${entityId}/photos`);
  }
}

// --- Full Operational Data Purge (Super Admin / Admin Reset) ---
async function deleteCollectionDocs(pathSegments: string[]): Promise<number> {
  let deleted = 0;
  while (true) {
    const colRef = collection(db, pathSegments[0], ...pathSegments.slice(1));
    const snap = await getDocs(query(colRef, limit(200)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < 200) break;
  }
  return deleted;
}

export async function purgeAllOperationalData(currentUserUid: string): Promise<number> {
  try {
    let totalDeleted = 0;

    // 1. Parcels + events + photos
    while (true) {
      const parcelsSnap = await getDocs(query(collection(db, 'parcels'), limit(100)));
      if (parcelsSnap.empty) break;
      for (const pDoc of parcelsSnap.docs) {
        totalDeleted += await deleteCollectionDocs(['parcels', pDoc.id, 'events']);
        totalDeleted += await deleteCollectionDocs(['parcels', pDoc.id, 'photos']);
        totalDeleted += await deleteCollectionDocs(['trackingPublic', pDoc.id, 'events']);
        await deleteDoc(doc(db, 'trackingPublic', pDoc.id)).catch(() => {});
        await deleteDoc(pDoc.ref);
        totalDeleted += 1;
      }
      if (parcelsSnap.size < 100) break;
    }

    // 2. Agencies, vehicles, customers (+ their photos)
    for (const colName of ['agencies', 'vehicles', 'customers'] as const) {
      while (true) {
        const snap = await getDocs(query(collection(db, colName), limit(100)));
        if (snap.empty) break;
        for (const d of snap.docs) {
          totalDeleted += await deleteCollectionDocs([colName, d.id, 'photos']);
          await deleteDoc(d.ref);
          totalDeleted += 1;
        }
        if (snap.size < 100) break;
      }
    }

    // 3. Tariffs, disputes, checkpoints, activityLogs
    for (const colName of ['tariffs', 'disputes', 'checkpoints', 'activityLogs'] as const) {
      totalDeleted += await deleteCollectionDocs([colName]);
    }

    // 4. Non-super-admin users (+ their photos)
    const usersSnap = await getDocs(query(collection(db, 'users'), limit(200)));
    for (const uDoc of usersSnap.docs) {
      const data = uDoc.data() as UserProfile;
      if (uDoc.id === currentUserUid || data.role === 'super_admin') continue;
      totalDeleted += await deleteCollectionDocs(['users', uDoc.id, 'photos']);
      await deleteDoc(uDoc.ref);
      totalDeleted += 1;
    }

    // 5. Today's daily counter (direct doc delete since list is disabled)
    await deleteDoc(doc(db, 'counters', getTodayDateKey())).catch(() => {});

    return totalDeleted;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'purgeAllOperationalData');
  }
}
