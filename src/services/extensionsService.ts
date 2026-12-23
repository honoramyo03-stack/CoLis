import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  CashHandover,
  CashHandoverStatus,
  DEFAULT_USSD_HINTS,
  DeliveryRating,
  EntityPhoto,
  FraudAlert,
  FraudAlertType,
  Parcel,
  ParcelPayment,
  PaymentAccount,
  PaymentMethod,
  RoadAdvisory,
  ScheduledDeparture,
  VehicleExpense,
  VehicleLocation,
} from '../types/logistics';
import { recordToVault } from './logisticsService';

function makeExtId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

// --- 1. Scheduled Departures (Public read, Staff update capacity/status, Admin CRUD) ---
export async function fetchDepartures(): Promise<ScheduledDeparture[]> {
  try {
    const q = query(collection(db, 'departures'), orderBy('departureDate', 'asc'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ScheduledDeparture);
  } catch (error) {
    try {
      const snap = await getDocs(query(collection(db, 'departures'), limit(60)));
      const rows = snap.docs.map((d) => d.data() as ScheduledDeparture);
      return rows.sort((a, b) =>
        `${a.departureDate} ${a.departureTime}`.localeCompare(`${b.departureDate} ${b.departureTime}`)
      );
    } catch {
      handleFirestoreError(error, OperationType.LIST, 'departures');
    }
  }
}

export async function saveDeparture(
  departure: Omit<ScheduledDeparture, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<ScheduledDeparture> {
  const id = departure.id || makeExtId('DEP');
  const payload = {
    id,
    code: (departure.code || id.slice(0, 12)).trim().toUpperCase(),
    originAgencyId: departure.originAgencyId || '',
    originAgencyName: (departure.originAgencyName || departure.originCity).trim(),
    originCity: departure.originCity.trim(),
    destinationAgencyId: departure.destinationAgencyId || '',
    destinationAgencyName: (departure.destinationAgencyName || departure.destinationCity).trim(),
    destinationCity: departure.destinationCity.trim(),
    departureDate: departure.departureDate.trim(),
    departureTime: departure.departureTime.trim(),
    cutoffTime: (departure.cutoffTime || '').trim(),
    estimatedDurationHours: Math.max(1, Number(departure.estimatedDurationHours || 24)),
    vehicleId: departure.vehicleId || '',
    vehiclePlate: (departure.vehiclePlate || '').trim().toUpperCase(),
    vehicleLabel: (departure.vehicleLabel || '').trim(),
    capacityKg: Math.max(1, Number(departure.capacityKg || 500)),
    bookedKg: Math.max(0, Number(departure.bookedKg || 0)),
    bookedParcels: Math.max(0, Math.round(Number(departure.bookedParcels || 0))),
    transportMode: departure.transportMode || 'standard',
    status: departure.status,
    publicNote: (departure.publicNote || '').trim(),
  };

  try {
    const ref = doc(db, 'departures', id);
    if (isNew) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...payload, updatedAt: serverTimestamp() });
    }
    await recordToVault('departure', id, isNew ? 'create' : 'update', payload, {
      summary: `${payload.originCity} -> ${payload.destinationCity} (${payload.departureDate} ${payload.departureTime})`,
    });
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `departures/${id}`);
  }
}

export async function updateDepartureLoad(
  departure: ScheduledDeparture,
  updates: Partial<Pick<ScheduledDeparture, 'bookedKg' | 'bookedParcels' | 'status' | 'publicNote'>>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'departures', departure.id), {
      bookedKg: Math.max(0, Number(updates.bookedKg ?? departure.bookedKg)),
      bookedParcels: Math.max(0, Math.round(Number(updates.bookedParcels ?? departure.bookedParcels))),
      status: updates.status ?? departure.status,
      publicNote: (updates.publicNote ?? departure.publicNote ?? '').trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `departures/${departure.id}`);
  }
}

export async function deleteDeparture(departureId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'departures', departureId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `departures/${departureId}`);
  }
}

// --- 2. RN5 Road & Weather Advisories (Public read) ---
export async function fetchRoadAdvisories(): Promise<RoadAdvisory[]> {
  try {
    const snap = await getDocs(query(collection(db, 'roadAdvisories'), limit(20)));
    return snap.docs.map((d) => d.data() as RoadAdvisory);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'roadAdvisories');
  }
}

export async function saveRoadAdvisory(
  advisory: Omit<RoadAdvisory, 'updatedAt'>
): Promise<void> {
  const id = advisory.id || makeExtId('RD');
  const payload = {
    id,
    segmentLabel: advisory.segmentLabel.trim(),
    fromCity: advisory.fromCity.trim(),
    toCity: advisory.toCity.trim(),
    status: advisory.status,
    extraDelayHours: Math.max(0, Math.min(240, Number(advisory.extraDelayHours || 0))),
    weatherNote: (advisory.weatherNote || '').trim(),
    message: (advisory.message || '').trim(),
    updatedByName: (advisory.updatedByName || '').trim(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'roadAdvisories', id), payload);
    await recordToVault('road_advisory', id, 'update', payload, {
      summary: `${payload.segmentLabel} (${payload.status})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `roadAdvisories/${id}`);
  }
}

export async function deleteRoadAdvisory(advisoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'roadAdvisories', advisoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `roadAdvisories/${advisoryId}`);
  }
}

// --- 3. Live Vehicle GPS Locations (Public read, zero PII, throttled writes) ---
export async function fetchVehicleLocations(): Promise<VehicleLocation[]> {
  try {
    const snap = await getDocs(query(collection(db, 'vehicleLocations'), limit(40)));
    return snap.docs.map((d) => d.data() as VehicleLocation);
  } catch {
    return [];
  }
}

export async function publishVehicleLocation(
  location: Omit<VehicleLocation, 'updatedAt'>
): Promise<void> {
  try {
    await setDoc(doc(db, 'vehicleLocations', location.vehicleId), {
      vehicleId: location.vehicleId,
      plateNumber: location.plateNumber.trim().toUpperCase(),
      vehicleLabel: (location.vehicleLabel || '').trim(),
      lat: Number(location.lat),
      lng: Number(location.lng),
      speedKmh: Math.max(0, Math.min(250, Number(location.speedKmh || 0))),
      heading: Math.max(0, Math.min(360, Number(location.heading || 0))),
      status: location.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `vehicleLocations/${location.vehicleId}`);
  }
}

// --- 4. Vehicle Expenses & Profitability ---
export async function fetchVehicleExpenses(): Promise<VehicleExpense[]> {
  try {
    const snap = await getDocs(query(collection(db, 'vehicleExpenses'), limit(150)));
    const rows = snap.docs.map((d) => d.data() as VehicleExpense);
    return rows.sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'vehicleExpenses');
  }
}

export async function addVehicleExpense(
  expense: Omit<VehicleExpense, 'id' | 'createdAt'>
): Promise<VehicleExpense> {
  const id = makeExtId('EXP');
  const payload = {
    ...expense,
    id,
    amountMGA: Math.max(0, Math.round(Number(expense.amountMGA || 0))),
    description: (expense.description || '').trim(),
    departureId: (expense.departureId || '').trim(),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'vehicleExpenses', id), payload);
    await recordToVault('vehicle_expense', id, 'create', payload, {
      summary: `${expense.vehiclePlate} · ${expense.category} · ${payload.amountMGA} Ar`,
    });
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `vehicleExpenses/${id}`);
  }
}

export async function deleteVehicleExpense(expenseId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'vehicleExpenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `vehicleExpenses/${expenseId}`);
  }
}

// --- 5. Cash Handovers (Clôture & remise de caisse validée) ---
export async function fetchCashHandovers(
  roleIsManager: boolean,
  uid: string
): Promise<CashHandover[]> {
  try {
    const q = roleIsManager
      ? query(collection(db, 'cashHandovers'), limit(100))
      : query(collection(db, 'cashHandovers'), where('agentUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => d.data() as CashHandover);
    return rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'cashHandovers');
  }
}

export async function submitCashHandover(input: {
  dateKey: string;
  agencyId?: string;
  agencyName: string;
  agentUid: string;
  agentName: string;
  expectedAmountMGA: number;
  declaredAmountMGA: number;
  note?: string;
}): Promise<CashHandover> {
  const id = makeExtId('CSH');
  const expected = Math.max(0, Math.round(input.expectedAmountMGA));
  const declared = Math.max(0, Math.round(input.declaredAmountMGA));
  const discrepancy = declared - expected;

  const payload = {
    id,
    dateKey: input.dateKey,
    agencyId: input.agencyId || '',
    agencyName: input.agencyName.trim(),
    agentUid: input.agentUid,
    agentName: input.agentName.trim(),
    expectedAmountMGA: expected,
    declaredAmountMGA: declared,
    discrepancyMGA: discrepancy,
    note: (input.note || '').trim(),
    status: 'soumis' as CashHandoverStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'cashHandovers', id), payload);
    if (Math.abs(discrepancy) >= 500) {
      await createFraudAlert({
        type: 'cash_discrepancy',
        severity: Math.abs(discrepancy) >= 20000 ? 'high' : 'medium',
        targetCode: id,
        actorUid: input.agentUid,
        actorName: input.agentName,
        description: `Écart de remise de caisse (${input.agencyName}) : déclaré ${declared} Ar vs attendu ${expected} Ar (écart ${discrepancy > 0 ? '+' : ''}${discrepancy} Ar).`,
      }).catch(() => {});
    }
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `cashHandovers/${id}`);
  }
}

export async function reviewCashHandover(
  handover: CashHandover,
  status: CashHandoverStatus,
  reviewer: { uid: string; displayName: string },
  reviewNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'cashHandovers', handover.id), {
      status,
      reviewedByUid: reviewer.uid,
      reviewedByName: reviewer.displayName,
      reviewNote: reviewNote.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cashHandovers/${handover.id}`);
  }
}

// --- 6. Fraud Alerts ---
export async function fetchFraudAlerts(): Promise<FraudAlert[]> {
  try {
    const snap = await getDocs(query(collection(db, 'fraudAlerts'), limit(100)));
    return snap.docs.map((d) => d.data() as FraudAlert);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'fraudAlerts');
  }
}

export async function createFraudAlert(input: {
  type: FraudAlertType;
  severity: 'low' | 'medium' | 'high';
  targetCode: string;
  actorUid?: string;
  actorName?: string;
  description: string;
}): Promise<void> {
  const id = makeExtId('FRD');
  const payload = {
    id,
    type: input.type,
    severity: input.severity,
    targetCode: input.targetCode.slice(0, 64),
    actorUid: input.actorUid || '',
    actorName: (input.actorName || '').slice(0, 120),
    description: input.description.slice(0, 500),
    status: 'ouvert' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'fraudAlerts', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `fraudAlerts/${id}`);
  }
}

export async function resolveFraudAlert(
  alertId: string,
  status: 'en_examen' | 'resolu',
  resolutionNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'fraudAlerts', alertId), {
      status,
      resolutionNote: resolutionNote.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `fraudAlerts/${alertId}`);
  }
}

// --- 7. Delivery Ratings (1-5 stars) ---
export async function fetchDeliveryRatings(
  isStaff: boolean,
  uid: string
): Promise<DeliveryRating[]> {
  try {
    const q = isStaff
      ? query(collection(db, 'deliveryRatings'), limit(150))
      : query(collection(db, 'deliveryRatings'), where('authorUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as DeliveryRating);
  } catch {
    return [];
  }
}

export async function submitDeliveryRating(input: {
  trackingCode: string;
  authorUid: string;
  authorName: string;
  stars: number;
  comment?: string;
}): Promise<DeliveryRating> {
  const id = `RAT-${input.trackingCode}`;
  const payload: DeliveryRating = {
    id,
    trackingCode: input.trackingCode,
    authorUid: input.authorUid,
    authorName: input.authorName.trim(),
    stars: Math.max(1, Math.min(5, Math.round(input.stars))),
    comment: (input.comment || '').trim().slice(0, 400),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'deliveryRatings', id), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `deliveryRatings/${id}`);
  }
}

// --- 8. Partial Parcel Payments ---
export async function fetchParcelPayments(trackingCode: string): Promise<ParcelPayment[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'parcels', trackingCode, 'payments'), limit(30))
    );
    return snap.docs.map((d) => d.data() as ParcelPayment);
  } catch {
    return [];
  }
}

export async function recordParcelPayment(
  parcel: Parcel,
  input: {
    amountMGA: number;
    method: PaymentMethod;
    reference?: string;
    note?: string;
    actorUid: string;
    actorName: string;
  }
): Promise<{ paidAmountMGA: number; remainingAmountMGA: number; paymentStatus: Parcel['paymentStatus'] }> {
  const id = makeExtId('PAY');
  const amount = Math.max(1, Math.round(input.amountMGA));
  const previousPaid = Number(
    parcel.paidAmountMGA ?? (parcel.paymentStatus === 'paye' ? parcel.priceMGA : 0)
  );
  const newPaid = Math.min(parcel.priceMGA, previousPaid + amount);
  const remaining = Math.max(0, parcel.priceMGA - newPaid);
  const newStatus: Parcel['paymentStatus'] =
    remaining <= 0 ? 'paye' : newPaid > 0 ? 'partiel' : 'non_paye';

  try {
    await setDoc(doc(db, 'parcels', parcel.trackingCode, 'payments', id), {
      id,
      trackingCode: parcel.trackingCode,
      amountMGA: amount,
      method: input.method,
      reference: (input.reference || '').trim(),
      note: (input.note || '').trim(),
      actorUid: input.actorUid,
      actorName: input.actorName.trim(),
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'parcels', parcel.trackingCode), {
      paidAmountMGA: newPaid,
      remainingAmountMGA: remaining,
      paymentStatus: newStatus,
      paymentMethod: input.method,
      ...(input.reference ? { paymentReference: input.reference.trim() } : {}),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'trackingPublic', parcel.trackingCode), {
      paymentStatus: newStatus,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    return { paidAmountMGA: newPaid, remainingAmountMGA: remaining, paymentStatus: newStatus };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `parcels/${parcel.trackingCode}/payments/${id}`);
  }
}

// --- 9. Multi-piece checklist & Return to sender ---
export async function updateParcelScannedPieces(
  trackingCode: string,
  scannedPieces: number[]
): Promise<void> {
  try {
    const clean = Array.from(new Set(scannedPieces.filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))).sort(
      (a, b) => a - b
    );
    await updateDoc(doc(db, 'parcels', trackingCode), {
      scannedPieces: clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `parcels/${trackingCode}`);
  }
}

export async function updateParcelReturnStatus(
  trackingCode: string,
  returnStatus: NonNullable<Parcel['returnStatus']>,
  note?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'parcels', trackingCode), {
      returnStatus,
      ...(note ? { internalComments: note.slice(0, 1000) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `parcels/${trackingCode}`);
  }
}

// --- 10. Dispute photo attachments ---
export async function fetchDisputePhotos(disputeId: string): Promise<EntityPhoto[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'disputes', disputeId, 'photos'), limit(10))
    );
    return snap.docs.map((d) => d.data() as EntityPhoto);
  } catch {
    return [];
  }
}

export async function uploadDisputePhotos(
  disputeId: string,
  photos: Array<{ dataUrl: string; fileName?: string }>,
  uploadedByUid: string
): Promise<void> {
  for (const photo of photos.slice(0, 5)) {
    const photoId = makeExtId('DPH');
    await setDoc(doc(db, 'disputes', disputeId, 'photos', photoId), {
      id: photoId,
      dataUrl: photo.dataUrl,
      fileName: (photo.fileName || 'litige.jpg').slice(0, 160),
      uploadedByUid,
      createdAt: serverTimestamp(),
    });
  }
}

// --- 11. Browser Notification API & Backend Dispatch Webhook ---
export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function showLocalParcelNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    // ignore in restricted contexts
  }
}

export async function dispatchParcelWebhookNotification(payload: {
  trackingCode: string;
  recipientPhone: string;
  statusLabel: string;
  channel: 'sms' | 'whatsapp';
  pickupCode?: string;
}): Promise<{ queued: boolean; providerConfigured: boolean; whatsappDeepLink?: string } | null> {
  try {
    const res = await fetch('/api/v1/notifications/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as { queued: boolean; providerConfigured: boolean; whatsappDeepLink?: string };
  } catch {
    return null;
  }
}

export async function verifyMobileMoneyReference(params: {
  trackingCode: string;
  operator: 'mvola' | 'orange_money' | 'airtel_money';
  reference: string;
}): Promise<{ status: string; merchantConfigured: boolean; message: string } | null> {
  try {
    const res = await fetch('/api/v1/payments/mobile-money/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) return null;
    return (await res.json()) as { status: string; merchantConfigured: boolean; message: string };
  } catch {
    return null;
  }
}

// Parse multi-piece QR/barcode format: "261223-0001-2" -> { baseCode: "261223-0001", pieceNumber: 2 }
export function parsePieceCode(raw: string): { baseCode: string; pieceNumber: number | null } {
  const cleaned = raw.trim().toUpperCase();
  const match = cleaned.match(/^(.+-\d{4})-(\d{1,2})$/);
  if (match) {
    const piece = parseInt(match[2], 10);
    if (piece >= 1 && piece <= 50) {
      return { baseCode: match[1], pieceNumber: piece };
    }
  }
  return { baseCode: cleaned, pieceNumber: null };
}

// --- Payment Accounts (company receiving numbers for MVola / Orange / Airtel / Bank) ---

export function findBestPaymentAccount(
  accounts: PaymentAccount[],
  method: string,
  agencyId?: string
): PaymentAccount | null {
  const norm = method.trim().toLowerCase();
  if (!norm) return null;
  const active = accounts.filter(
    (a) => a.isActive && a.method.trim().toLowerCase() === norm
  );
  if (active.length === 0) return null;

  if (agencyId) {
    const agencyDefault = active.find((a) => a.agencyId === agencyId && a.isDefault);
    if (agencyDefault) return agencyDefault;
    const agencyAny = active.find((a) => a.agencyId === agencyId);
    if (agencyAny) return agencyAny;
  }

  const globalDefault = active.find((a) => !a.agencyId && a.isDefault);
  if (globalDefault) return globalDefault;
  const globalAny = active.find((a) => !a.agencyId);
  if (globalAny) return globalAny;
  return active.find((a) => a.isDefault) || active[0];
}

export async function fetchPaymentAccounts(): Promise<PaymentAccount[]> {
  try {
    const snap = await getDocs(query(collection(db, 'paymentAccounts'), limit(60)));
    return snap.docs
      .map((d) => ({ ...(d.data() as PaymentAccount), id: d.id }))
      .sort((a, b) => {
        if (Boolean(b.isDefault) !== Boolean(a.isDefault)) {
          return b.isDefault ? 1 : -1;
        }
        return (a.sortOrder ?? 99) - (b.sortOrder ?? 99);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'paymentAccounts');
  }
}

export async function savePaymentAccount(
  account: Omit<PaymentAccount, 'updatedAt'>,
  isNew: boolean
): Promise<PaymentAccount> {
  const id = account.id || makeExtId('PAYACC');
  const method = account.method.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
  const payload: Omit<PaymentAccount, 'updatedAt'> = {
    id,
    method: method || 'mvola',
    label: account.label.trim().slice(0, 120),
    accountNumber: account.accountNumber.trim().slice(0, 64),
    accountName: account.accountName.trim().slice(0, 140),
    agencyId: (account.agencyId || '').trim().slice(0, 64),
    agencyName: (account.agencyName || '').trim().slice(0, 120),
    ussdCode: (account.ussdCode || DEFAULT_USSD_HINTS[method] || '').trim().slice(0, 40),
    instructions: (account.instructions || '').trim().slice(0, 300),
    isActive: Boolean(account.isActive),
    isDefault: Boolean(account.isDefault),
    sortOrder: Math.max(0, Math.min(999, Math.round(Number(account.sortOrder ?? 10)))),
  };

  try {
    const ref = doc(db, 'paymentAccounts', id);
    if (isNew) {
      await setDoc(ref, { ...payload, updatedAt: serverTimestamp() });
    } else {
      await updateDoc(ref, { ...payload, updatedAt: serverTimestamp() });
    }
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `paymentAccounts/${id}`);
  }
}

export async function deletePaymentAccount(accountId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'paymentAccounts', accountId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `paymentAccounts/${accountId}`);
  }
}
