import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import { db, isFirestoreOfflineError } from '../lib/firebase';
import {
  ActivityLog,
  Agency,
  CashHandover,
  Checkpoint,
  DeliveryRating,
  Dispute,
  FraudAlert,
  Parcel,
  ParcelEvent,
  PaymentAccount,
  RoadAdvisory,
  ScheduledDeparture,
  Tariff,
  TrackingPublic,
  TrackingPublicEvent,
  Vehicle,
  VehicleExpense,
  VehicleLocation,
  parseToDate,
} from '../types/logistics';

function sortByTimestampDesc<T extends { createdAt?: unknown; updatedAt?: unknown }>(rows: T[]): T[] {
  return rows.sort((a, b) => {
    const tb = (parseToDate(b.updatedAt) || parseToDate(b.createdAt))?.getTime() || 0;
    const ta = (parseToDate(a.updatedAt) || parseToDate(a.createdAt))?.getTime() || 0;
    return tb - ta;
  });
}

function sortByCreatedAsc<T extends { createdAt?: unknown }>(rows: T[]): T[] {
  return rows.sort((a, b) => {
    const ta = parseToDate(a.createdAt)?.getTime() || 0;
    const tb = parseToDate(b.createdAt)?.getTime() || 0;
    return ta - tb;
  });
}

function dedupeById<T extends { id?: string }>(rows: T[]): T[] {
  const seen = new Map<string, T>();
  for (const row of rows) {
    if (row.id) {
      seen.set(row.id, row);
    }
  }
  return Array.from(seen.values());
}

function handleSnapshotError(label: string, error: unknown): void {
  if (isFirestoreOfflineError(error)) {
    return;
  }
  console.warn(`Live sync (${label}) warning:`, error);
}

// --- Public (Zero PII) ---

export function subscribePublicTracking(
  trackingCode: string,
  onUpdate: (data: { tracking: TrackingPublic | null; events: TrackingPublicEvent[] }) => void
): Unsubscribe {
  const clean = trackingCode.trim().toUpperCase();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(clean)) {
    return () => {};
  }

  let latestTracking: TrackingPublic | null = null;
  let latestEvents: TrackingPublicEvent[] = [];

  const emit = () => {
    onUpdate({ tracking: latestTracking, events: latestEvents });
  };

  const unsubDoc = onSnapshot(
    doc(db, 'trackingPublic', clean),
    (snap) => {
      latestTracking = snap.exists() ? (snap.data() as TrackingPublic) : null;
      emit();
    },
    (err) => handleSnapshotError(`trackingPublic/${clean}`, err)
  );

  const unsubEvents = onSnapshot(
    query(collection(db, 'trackingPublic', clean, 'events'), limit(60)),
    (snap) => {
      latestEvents = sortByCreatedAsc(snap.docs.map((d) => d.data() as TrackingPublicEvent));
      emit();
    },
    (err) => handleSnapshotError(`trackingPublic/${clean}/events`, err)
  );

  return () => {
    unsubDoc();
    unsubEvents();
  };
}

export function subscribeDepartures(onUpdate: (rows: ScheduledDeparture[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'departures'), limit(60)),
    (snap) => {
      const rows = dedupeById(
        snap.docs.map((d) => ({ ...(d.data() as ScheduledDeparture), id: d.id }))
      ).sort((a, b) =>
        `${a.departureDate || ''} ${a.departureTime || ''}`.localeCompare(
          `${b.departureDate || ''} ${b.departureTime || ''}`
        )
      );
      onUpdate(rows);
    },
    (err) => handleSnapshotError('departures', err)
  );
}

export function subscribeRoadAdvisories(onUpdate: (rows: RoadAdvisory[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'roadAdvisories'), limit(20)),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as RoadAdvisory));
    },
    (err) => handleSnapshotError('roadAdvisories', err)
  );
}

export function subscribeVehicleLocations(onUpdate: (rows: VehicleLocation[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'vehicleLocations'), limit(40)),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as VehicleLocation));
    },
    (err) => handleSnapshotError('vehicleLocations', err)
  );
}

export function subscribeAgencies(onUpdate: (rows: Agency[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'agencies'), limit(60)),
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as Agency)
        .sort((a, b) => (a.corridorOrder ?? 99) - (b.corridorOrder ?? 99));
      onUpdate(rows);
    },
    (err) => handleSnapshotError('agencies', err)
  );
}

export function subscribeCheckpoints(onUpdate: (rows: Checkpoint[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'checkpoints'), limit(80)),
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as Checkpoint)
        .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      onUpdate(rows);
    },
    (err) => handleSnapshotError('checkpoints', err)
  );
}

export function subscribeTariffs(onUpdate: (rows: Tariff[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'tariffs'), limit(60)),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as Tariff));
    },
    (err) => handleSnapshotError('tariffs', err)
  );
}

export function subscribeVehicles(onUpdate: (rows: Vehicle[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'vehicles'), limit(60)),
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as Vehicle));
    },
    (err) => handleSnapshotError('vehicles', err)
  );
}

// --- Client-scoped ---

export function subscribeMyParcels(uid: string, onUpdate: (rows: Parcel[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'parcels'), where('createdByUid', '==', uid), limit(50)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as Parcel)));
    },
    (err) => handleSnapshotError('myParcels', err)
  );
}

// --- Staff / Agent / Admin (always gate on staff auth before calling!) ---

export function subscribeStaffParcels(onUpdate: (rows: Parcel[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'parcels'), limit(200)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as Parcel)));
    },
    (err) => handleSnapshotError('parcels', err)
  );
}

export function subscribeParcelEvents(
  trackingCode: string,
  onUpdate: (rows: ParcelEvent[]) => void
): Unsubscribe {
  const clean = trackingCode.trim().toUpperCase();
  if (!clean) return () => {};
  return onSnapshot(
    query(collection(db, 'parcels', clean, 'events'), limit(60)),
    (snap) => {
      onUpdate(sortByCreatedAsc(snap.docs.map((d) => d.data() as ParcelEvent)));
    },
    (err) => handleSnapshotError(`parcels/${clean}/events`, err)
  );
}

export function subscribeDisputes(onUpdate: (rows: Dispute[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'disputes'), limit(100)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as Dispute)));
    },
    (err) => handleSnapshotError('disputes', err)
  );
}

export function subscribeActivityLogs(onUpdate: (rows: ActivityLog[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'activityLogs'), limit(80)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as ActivityLog)));
    },
    (err) => handleSnapshotError('activityLogs', err)
  );
}

export function subscribeCashHandovers(onUpdate: (rows: CashHandover[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'cashHandovers'), limit(100)),
    (snap) => {
      const rows = snap.docs
        .map((d) => d.data() as CashHandover)
        .sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''));
      onUpdate(rows);
    },
    (err) => handleSnapshotError('cashHandovers', err)
  );
}

export function subscribeFraudAlerts(onUpdate: (rows: FraudAlert[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'fraudAlerts'), limit(100)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as FraudAlert)));
    },
    (err) => handleSnapshotError('fraudAlerts', err)
  );
}

export function subscribeVehicleExpenses(onUpdate: (rows: VehicleExpense[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'vehicleExpenses'), limit(150)),
    (snap) => {
      const rows = dedupeById(
        snap.docs.map((d) => ({ ...(d.data() as VehicleExpense), id: d.id }))
      ).sort((a, b) => (b.expenseDate || '').localeCompare(a.expenseDate || ''));
      onUpdate(rows);
    },
    (err) => handleSnapshotError('vehicleExpenses', err)
  );
}

export function subscribeDeliveryRatings(onUpdate: (rows: DeliveryRating[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'deliveryRatings'), limit(150)),
    (snap) => {
      onUpdate(sortByTimestampDesc(snap.docs.map((d) => d.data() as DeliveryRating)));
    },
    (err) => handleSnapshotError('deliveryRatings', err)
  );
}

export function subscribePaymentAccounts(onUpdate: (rows: PaymentAccount[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'paymentAccounts'), limit(60)),
    (snap) => {
      const rows = dedupeById(
        snap.docs.map((d) => ({ ...(d.data() as PaymentAccount), id: d.id }))
      ).sort((a, b) => {
        if (Boolean(b.isDefault) !== Boolean(a.isDefault)) {
          return b.isDefault ? 1 : -1;
        }
        return (a.sortOrder ?? 99) - (b.sortOrder ?? 99);
      });
      onUpdate(rows);
    },
    (err) => handleSnapshotError('paymentAccounts', err)
  );
}
