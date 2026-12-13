import { useEffect, useState } from 'react';
import {
  Agency,
  Checkpoint,
  PARCEL_STATUS_META,
  Parcel,
  ParcelStatus,
  PaymentStatus,
  ScanMethod,
  UserRole,
  Vehicle,
} from '../types/logistics';
import { updateParcelCheckpoint } from '../services/logisticsService';

const CACHE_KEY = 'tanacolis_offline_cache_v1';
const QUEUE_KEY = 'tanacolis_offline_checkpoint_queue_v1';
const QUEUE_EVENT = 'tanacolis:offline-queue-change';

export interface OfflineOperationalCache {
  updatedAt: number;
  agencies: Agency[];
  checkpoints: Checkpoint[];
  vehicles: Vehicle[];
  parcels: Parcel[];
}

export interface OfflineCheckpointAction {
  id: string;
  queuedAt: number;
  parcel: Parcel;
  newStatus: ParcelStatus;
  agency: { id: string; name: string; city: string };
  actor: { uid: string; displayName: string; role: UserRole; deviceInfo?: string };
  options: {
    scanMethod: ScanMethod;
    note?: string;
    vehicleId?: string;
    vehiclePlate?: string;
    deliveryPhotoDataUrl?: string;
    recipientSignatureDataUrl?: string;
    paymentStatus?: PaymentStatus;
  };
  attempts: number;
  lastError?: string;
}

function emitQueueChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(QUEUE_EVENT));
  }
}

export function readOfflineCache(): OfflineOperationalCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as OfflineOperationalCache;
  } catch {
    return null;
  }
}

export function writeOfflineCache(data: Omit<OfflineOperationalCache, 'updatedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    // Strip heavy base64 photos from cached parcel list to keep localStorage fast and compact
    const compactParcels = data.parcels.slice(0, 120).map((p) => ({
      ...p,
      parcelPhotoDataUrl: undefined,
      deliveryPhotoDataUrl: undefined,
      recipientSignatureDataUrl: undefined,
    }));
    const payload: OfflineOperationalCache = {
      updatedAt: Date.now(),
      agencies: data.agencies,
      checkpoints: data.checkpoints,
      vehicles: data.vehicles,
      parcels: compactParcels,
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function applyOptimisticParcelUpdateInCache(
  trackingCode: string,
  newStatus: ParcelStatus,
  agency: { id: string; name: string },
  paymentStatus?: PaymentStatus
): void {
  const existing = readOfflineCache();
  if (!existing) return;
  const updatedParcels = existing.parcels.map((p) =>
    p.trackingCode === trackingCode
      ? {
          ...p,
          status: newStatus,
          currentAgencyId: agency.id,
          currentAgencyName: agency.name,
          ...(paymentStatus ? { paymentStatus } : {}),
        }
      : p
  );
  writeOfflineCache({
    agencies: existing.agencies,
    checkpoints: existing.checkpoints,
    vehicles: existing.vehicles,
    parcels: updatedParcels,
  });
}

export function getOfflineQueue(): OfflineCheckpointAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineCheckpointAction[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: OfflineCheckpointAction[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    emitQueueChange();
  } catch {
    // ignore storage errors
  }
}

export function enqueueOfflineCheckpointAction(
  item: Omit<OfflineCheckpointAction, 'id' | 'queuedAt' | 'attempts'>
): OfflineCheckpointAction {
  const current = getOfflineQueue();
  const entry: OfflineCheckpointAction = {
    ...item,
    id: `OFF-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    queuedAt: Date.now(),
    attempts: 0,
  };
  saveOfflineQueue([...current, entry]);
  applyOptimisticParcelUpdateInCache(
    item.parcel.trackingCode,
    item.newStatus,
    item.agency,
    item.options.paymentStatus
  );
  return entry;
}

export function clearFailedOfflineItem(id: string): void {
  const current = getOfflineQueue();
  saveOfflineQueue(current.filter((i) => i.id !== id));
}

export function isLikelyNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('deadline') ||
    msg.includes('err_internet_disconnected')
  );
}

let syncInProgress = false;

export async function syncOfflineQueue(): Promise<{
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
}> {
  if (syncInProgress) {
    const rem = getOfflineQueue().length;
    return { syncedCount: 0, failedCount: 0, remainingCount: rem };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const rem = getOfflineQueue().length;
    return { syncedCount: 0, failedCount: 0, remainingCount: rem };
  }

  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  syncInProgress = true;
  let syncedCount = 0;
  let failedCount = 0;
  const remaining: OfflineCheckpointAction[] = [];

  try {
    for (const item of queue) {
      try {
        await updateParcelCheckpoint(
          item.parcel,
          item.newStatus,
          item.agency,
          item.actor,
          {
            ...item.options,
            note: item.options.note || `${PARCEL_STATUS_META[item.newStatus].label} (Synchro hors-ligne)`,
          }
        );
        syncedCount += 1;
      } catch (err) {
        failedCount += 1;
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    }
    saveOfflineQueue(remaining);
    return { syncedCount, failedCount, remainingCount: remaining.length };
  } finally {
    syncInProgress = false;
  }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function useOfflineQueueState() {
  const isOnline = useOnlineStatus();
  const [items, setItems] = useState<OfflineCheckpointAction[]>(() => getOfflineQueue());

  useEffect(() => {
    const refresh = () => setItems(getOfflineQueue());
    window.addEventListener(QUEUE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(QUEUE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  return {
    isOnline,
    pendingItems: items,
    pendingCount: items.length,
  };
}
