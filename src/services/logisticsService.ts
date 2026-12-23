import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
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
import {
  auth,
  db,
  getProvisioningAuth,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import {
  ActivityLog,
  Agency,
  CatalogOption,
  CatalogOptionCategory,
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
  Permission,
  PhotoEntityCollection,
  PortalAccess,
  ScanMethod,
  StaffAlias,
  StaffInvite,
  Tariff,
  TrackingPublic,
  TrackingPublicEvent,
  TransportMode,
  UserProfile,
  UserRole,
  VaultArchiveRecord,
  VaultEntityType,
  Vehicle,
  getRoleDefaultPermissions,
  isStaffRole,
  toInitials,
} from '../types/logistics';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function formatFrTimestampLabel(now: Date = new Date()): string {
  return now.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function sanitizeValueForVault(val: unknown): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') {
    return val.length > 150000 ? '[Contenu volumineux archivé]' : val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) return val.slice(0, 50).map(sanitizeValueForVault);
  if (typeof val === 'object') {
    if ('toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      return (val as { toDate: () => Date }).toDate().toISOString();
    }
    if ('_methodName' in val || 'isEqual' in val) {
      return new Date().toISOString();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 60)) {
      if (v !== undefined) out[k] = sanitizeValueForVault(v);
    }
    return out;
  }
  return String(val);
}

function buildVaultDoc(
  entityType: VaultEntityType,
  entityId: string,
  operation: VaultArchiveRecord['operation'],
  rawPayload: Record<string, unknown>,
  options?: { actorUid?: string; actorName?: string; summary?: string }
): VaultArchiveRecord | null {
  const uid = options?.actorUid || auth.currentUser?.uid;
  if (!uid) return null;
  const now = new Date();
  const dateHeure = formatFrTimestampLabel(now);
  const actorName = (options?.actorName || auth.currentUser?.displayName || auth.currentUser?.email || 'Système').slice(0, 120);
  const cleanPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawPayload).slice(0, 56)) {
    if (v !== undefined) cleanPayload[k] = sanitizeValueForVault(v);
  }
  cleanPayload.copieDateHeure = dateHeure;
  cleanPayload.copieIso = now.toISOString();
  cleanPayload.typeEnregistrement =
    operation === 'update'
      ? 'Copie suite à modification'
      : operation === 'create'
      ? 'Enregistrement initial'
      : 'Instantané protégé';

  const baseSummary = (options?.summary || '').trim();
  const fullSummary =
    operation === 'update'
      ? `Copie modifiée le ${dateHeure}${baseSummary ? ` · ${baseSummary}` : ''}`
      : baseSummary
      ? `${baseSummary} (${dateHeure})`
      : `Enregistrement du ${dateHeure}`;

  return {
    id: makeId('VLT'),
    entityType,
    entityId: entityId.slice(0, 128),
    operation,
    actorUid: uid,
    actorName,
    summary: fullSummary.slice(0, 240),
    payload: cleanPayload,
    recordedAt: serverTimestamp(),
  };
}

export async function recordToVault(
  entityType: VaultEntityType,
  entityId: string,
  operation: VaultArchiveRecord['operation'],
  rawPayload: Record<string, unknown>,
  options?: { actorUid?: string; actorName?: string; summary?: string }
): Promise<void> {
  const vaultDoc = buildVaultDoc(entityType, entityId, operation, rawPayload, options);
  if (!vaultDoc) return;
  try {
    await setDoc(doc(db, 'vaultArchive', vaultDoc.id), vaultDoc);
  } catch (err) {
    console.warn('Vault archive write notice:', err);
  }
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
      let candidate = snap.exists() ? Number(snap.data().lastSeq || 0) + 1 : 1;

      // Skip any tracking code that already exists (e.g., if daily counter was reset/deleted)
      let freeFound = false;
      for (let attempt = 0; attempt < 25; attempt += 1) {
        if (candidate > 5000) {
          throw new Error(`Limite journalière de 5000 colis atteinte pour le ${dateKey}.`);
        }
        const code = `${dateKey}-${String(candidate).padStart(4, '0')}`;
        const existingPublic = await tx.get(doc(db, 'trackingPublic', code));
        if (!existingPublic.exists()) {
          freeFound = true;
          break;
        }
        candidate += 1;
      }

      if (!freeFound) {
        throw new Error(`Impossible d'allouer un code de suivi libre pour le ${dateKey}.`);
      }

      if (!snap.exists()) {
        tx.set(counterRef, {
          dateKey,
          lastSeq: candidate,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(counterRef, {
          lastSeq: candidate,
          updatedAt: serverTimestamp(),
        });
      }
      return candidate;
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
    await recordToVault('portal_access', portal.id, 'update', portal as unknown as Record<string, unknown>, {
      summary: `${portal.label} (${portal.enabled ? 'Actif' : 'Désactivé'})`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `portalAccess/${portal.id}`);
  }
}

export async function ensureDefaultPortalAccess(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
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
    if (isFirestoreOfflineError(error)) {
      console.warn('Portal access bootstrap skipped (client temporarily offline).');
      return;
    }
    console.warn('Portal access bootstrap check:', error);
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
    await recordToVault('agency', agency.id, isNew ? 'create' : 'update', payload, {
      summary: `${payload.name} (${payload.city})`,
    });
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

export async function saveTariff(tariff: Omit<Tariff, 'updatedAt'>, isNewHint?: boolean): Promise<void> {
  try {
    const ref = doc(db, 'tariffs', tariff.id);
    let isNew = isNewHint;
    if (isNew === undefined) {
      const existingSnap = await getDoc(ref);
      isNew = !existingSnap.exists();
    }
    const payload = {
      ...tariff,
      basePriceMGA: Math.max(0, Number(tariff.basePriceMGA) || 0),
      pricePerKgMGA: Math.max(0, Number(tariff.pricePerKgMGA) || 0),
      pricePerVolumeM3MGA: Math.max(0, Number(tariff.pricePerVolumeM3MGA) || 0),
      expressMultiplier: Math.max(1, Number(tariff.expressMultiplier) || 1),
      fragileSurchargeMGA: Math.max(0, Number(tariff.fragileSurchargeMGA) || 0),
      insuranceRatePercent: Math.max(0, Number(tariff.insuranceRatePercent) || 0),
      promoDiscountPercent: Math.min(90, Math.max(0, Number(tariff.promoDiscountPercent) || 0)),
      estimatedHours: Math.max(1, Math.round(Number(tariff.estimatedHours) || 24)),
    };
    await setDoc(ref, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    await recordToVault('tariff', tariff.id, isNew ? 'create' : 'update', payload, {
      summary: tariff.label,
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
    await recordToVault('vehicle', vehicle.id, isNew ? 'create' : 'update', payload, {
      summary: `${payload.plateNumber}${payload.model ? ` · ${payload.model}` : ''}`,
    });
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
    await recordToVault('customer', customer.id, isNew ? 'create' : 'update', customer as unknown as Record<string, unknown>, {
      summary: `${customer.fullName} (${customer.phone})`,
    });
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

// --- Users / Agents & Access Provisioning ---
async function sha256Hex(raw: string): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const encoded = new TextEncoder().encode(raw);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    h1 ^= raw.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return Math.abs(h1).toString(16).padStart(8, '0');
}

export function normalizeLoginName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export async function computeEmailInviteId(email: string): Promise<string> {
  const hex = await sha256Hex(email.trim().toLowerCase());
  return `inv_${hex}`;
}

export async function computeNameAliasId(displayName: string): Promise<string> {
  const hex = await sha256Hex(normalizeLoginName(displayName));
  return `als_${hex}`;
}

export async function fetchStaffInviteForEmail(email: string): Promise<StaffInvite | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  try {
    const id = await computeEmailInviteId(clean);
    const snap = await getDoc(doc(db, 'staffInvites', id));
    return snap.exists() ? (snap.data() as StaffInvite) : null;
  } catch {
    return null;
  }
}

export async function resolveLoginEmailFromIdentifier(
  identifier: string
): Promise<{ email: string; blockedOrInactive?: boolean } | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    return { email: trimmed.toLowerCase() };
  }
  try {
    const aliasId = await computeNameAliasId(trimmed);
    const snap = await getDoc(doc(db, 'staffAliases', aliasId));
    if (!snap.exists()) return null;
    const data = snap.data() as StaffAlias;
    return {
      email: data.loginEmail,
      blockedOrInactive: data.status !== 'active',
    };
  } catch {
    return null;
  }
}

async function syncStaffInviteAndAlias(profileData: {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  permissions?: Permission[];
  agencyId?: string;
  agencyName?: string;
  status: UserProfile['status'];
  pinCode?: string;
  badgeNumber?: string;
  jobTitle?: string;
  phone?: string;
  address?: string;
  notes?: string;
}): Promise<void> {
  const emailLower = profileData.email.trim().toLowerCase();
  if (!emailLower) return;

  const invId = await computeEmailInviteId(emailLower);
  const inviteDoc: Record<string, unknown> = {
    id: invId,
    email: emailLower,
    displayName: profileData.displayName.trim(),
    role: profileData.role,
    agencyId: profileData.agencyId || '',
    agencyName: profileData.agencyName || '',
    status: profileData.status,
    pinCode: profileData.pinCode || '',
    badgeNumber: profileData.badgeNumber || '',
    jobTitle: profileData.jobTitle || '',
    phone: profileData.phone || '',
    address: profileData.address || '',
    notes: profileData.notes || '',
    legacyUid: profileData.uid,
    updatedAt: serverTimestamp(),
  };
  if (Array.isArray(profileData.permissions)) {
    inviteDoc.permissions = profileData.permissions;
  }
  await setDoc(doc(db, 'staffInvites', invId), inviteDoc);

  const normName = normalizeLoginName(profileData.displayName);
  if (normName.length >= 2) {
    const aliasId = await computeNameAliasId(profileData.displayName);
    await setDoc(doc(db, 'staffAliases', aliasId), {
      id: aliasId,
      loginEmail: emailLower,
      status: profileData.status,
      updatedAt: serverTimestamp(),
    });
  }
}

export type ProvisionAuthOutcome =
  | { uid: string; status: 'created' }
  | { uid: null; status: 'skipped' | 'email_provider_disabled' | 'email_already_in_use' | 'weak_password' | 'error'; message?: string };

async function provisionStaffEmailAuthAccount(
  email: string,
  password: string
): Promise<ProvisionAuthOutcome> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || password.length < 6) {
    return { uid: null, status: 'skipped' };
  }
  const secondaryAuth = getProvisioningAuth();
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
    return { uid: cred.user.uid, status: 'created' };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code)
        : '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      return { uid: null, status: 'email_provider_disabled' };
    }
    if (code === 'auth/email-already-in-use') {
      return { uid: null, status: 'email_already_in_use' };
    }
    if (code === 'auth/weak-password') {
      return { uid: null, status: 'weak_password' };
    }
    return {
      uid: null,
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => {});
  }
}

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
  input: Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>,
  options?: { password?: string }
): Promise<{ uid: string; authStatus: ProvisionAuthOutcome['status'] }> {
  let uid = makeId('USR');
  let authStatus: ProvisionAuthOutcome['status'] = 'skipped';

  const trimmedPassword = options?.password?.trim() || '';
  if (trimmedPassword.length >= 6) {
    const outcome = await provisionStaffEmailAuthAccount(input.email, trimmedPassword);
    authStatus = outcome.status;
    if (outcome.uid) {
      uid = outcome.uid;
    }
  }

  try {
    const resolvedPermissions = Array.isArray(input.permissions)
      ? input.permissions
      : getRoleDefaultPermissions(input.role);

    const payload: Record<string, unknown> = {
      uid,
      email: input.email.trim().toLowerCase(),
      displayName: input.displayName.trim(),
      phone: input.phone?.trim() || '',
      role: input.role,
      permissions: resolvedPermissions,
      agencyId: input.agencyId || '',
      agencyName: input.agencyName || '',
      status: input.status || 'active',
      pinCode: input.pinCode?.trim() || '',
      badgeNumber: input.badgeNumber?.trim() || '',
      jobTitle: input.jobTitle?.trim() || '',
      address: input.address?.trim() || '',
      notes: input.notes?.trim() || '',
      lastDevice: input.lastDevice || 'Créé par Admin',
    };
    await setDoc(doc(db, 'users', uid), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await syncStaffInviteAndAlias({
      uid,
      email: String(payload.email),
      displayName: String(payload.displayName),
      role: input.role,
      permissions: resolvedPermissions,
      agencyId: input.agencyId || '',
      agencyName: input.agencyName || '',
      status: input.status || 'active',
      pinCode: String(payload.pinCode || ''),
      badgeNumber: String(payload.badgeNumber || ''),
      jobTitle: String(payload.jobTitle || ''),
      phone: String(payload.phone || ''),
      address: String(payload.address || ''),
      notes: String(payload.notes || ''),
    });
    await recordToVault('user', uid, 'create', payload, {
      summary: `${payload.displayName} (${payload.role})`,
    });
    return { uid, authStatus };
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
      | 'permissions'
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
  >,
  options?: { password?: string }
): Promise<{ uid: string; authStatus: ProvisionAuthOutcome['status'] }> {
  try {
    const userRef = doc(db, 'users', uid);
    const existingSnap = await getDoc(userRef);
    const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};

    const normalizedUpdates: Record<string, unknown> = { ...updates };
    if (typeof updates.email === 'string') {
      normalizedUpdates.email = updates.email.trim().toLowerCase();
    }

    let finalUid = uid;
    let authStatus: ProvisionAuthOutcome['status'] = 'skipped';
    const trimmedPassword = options?.password?.trim() || '';
    const targetEmail = String(normalizedUpdates.email || existingData.email || '');

    if (trimmedPassword.length >= 6 && uid.startsWith('USR-') && targetEmail) {
      const outcome = await provisionStaffEmailAuthAccount(targetEmail, trimmedPassword);
      authStatus = outcome.status;
      if (outcome.uid) {
        finalUid = outcome.uid;
        const migratedPayload: Record<string, unknown> = {
          ...existingData,
          ...normalizedUpdates,
          uid: finalUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        delete migratedPayload.lastLoginAt;
        await setDoc(doc(db, 'users', finalUid), migratedPayload);
        await deleteDoc(userRef).catch(() => {});
      }
    }

    if (finalUid === uid) {
      await updateDoc(userRef, {
        ...normalizedUpdates,
        updatedAt: serverTimestamp(),
      });
    }

    const merged = { ...existingData, ...normalizedUpdates, uid: finalUid } as UserProfile;
    if (merged.email && merged.displayName) {
      await syncStaffInviteAndAlias({
        uid: finalUid,
        email: merged.email,
        displayName: merged.displayName,
        role: merged.role,
        permissions: merged.permissions,
        agencyId: merged.agencyId,
        agencyName: merged.agencyName,
        status: merged.status || 'active',
        pinCode: merged.pinCode,
        badgeNumber: merged.badgeNumber,
        jobTitle: merged.jobTitle,
        phone: merged.phone,
        address: merged.address,
        notes: merged.notes,
      });
    }

    const oldEmail = typeof existingData.email === 'string' ? existingData.email.trim().toLowerCase() : '';
    const newEmail = typeof merged.email === 'string' ? merged.email.trim().toLowerCase() : '';
    if (oldEmail && newEmail && oldEmail !== newEmail) {
      const oldInvId = await computeEmailInviteId(oldEmail);
      await deleteDoc(doc(db, 'staffInvites', oldInvId)).catch(() => {});
    }
    const oldName = typeof existingData.displayName === 'string' ? existingData.displayName : '';
    if (oldName && merged.displayName && normalizeLoginName(oldName) !== normalizeLoginName(merged.displayName)) {
      const oldAlsId = await computeNameAliasId(oldName);
      await deleteDoc(doc(db, 'staffAliases', oldAlsId)).catch(() => {});
    }

    const fullSnapshot = { ...existingData, uid: finalUid, ...normalizedUpdates };
    await recordToVault('user', finalUid, 'update', fullSnapshot, {
      summary: String(updates.displayName || existingData.displayName || `Membre ${finalUid}`),
    });
    return { uid: finalUid, authStatus };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function deleteUserProfileAdmin(uid: string): Promise<void> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const data = snap.exists() ? (snap.data() as UserProfile) : null;
    await deleteDoc(userRef);
    if (data?.email) {
      const invId = await computeEmailInviteId(data.email);
      await deleteDoc(doc(db, 'staffInvites', invId)).catch(() => {});
    }
    if (data?.displayName) {
      const alsId = await computeNameAliasId(data.displayName);
      await deleteDoc(doc(db, 'staffAliases', alsId)).catch(() => {});
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

// --- Parcels ---
function extractTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'object' && val !== null) {
    if ('toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds: number }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  if (val instanceof Date) return val.getTime();
  return 0;
}

function isTransientFirestoreError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code).toLowerCase()
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code.includes('deadline-exceeded') ||
    code.includes('unavailable') ||
    msg.includes('exceeded the deadline') ||
    msg.includes('deadline')
  );
}

export async function fetchParcels(
  role: UserRole,
  uid: string,
  userPermissions?: Permission[]
): Promise<Parcel[]> {
  const parcelsRef = collection(db, 'parcels');
  const staff = isStaffRole(role, userPermissions);
  try {
    const q = staff
      ? query(parcelsRef, orderBy('createdAt', 'desc'), limit(50))
      : query(parcelsRef, where('createdByUid', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Parcel);
  } catch (error) {
    if (isTransientFirestoreError(error)) {
      try {
        await new Promise((r) => setTimeout(r, 350));
        const fallbackQ = staff
          ? query(parcelsRef, limit(35))
          : query(parcelsRef, where('createdByUid', '==', uid), limit(25));
        const retrySnap = await getDocs(fallbackQ);
        const rows = retrySnap.docs.map((d) => d.data() as Parcel);
        return rows.sort((a, b) => extractTimestampMs(b.createdAt) - extractTimestampMs(a.createdAt));
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.LIST, 'parcels');
      }
    }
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
  actor: { uid: string; displayName: string; role: UserRole; permissions?: Permission[]; deviceInfo?: string }
): Promise<Parcel> {
  const trackingCode = await allocateDailyTrackingCode();
  const receiptNumber = `REC-${trackingCode}`;
  const pickupCode = String(1000 + Math.floor(Math.random() * 9000));
  const status: ParcelStatus = 'enregistre';
  const statusMeta = PARCEL_STATUS_META[status];
  const eventId = makeId('EVT');
  const logId = makeId('LOG');

  const safeWeight = Number.isFinite(Number(input.weightKg)) ? Math.max(0.1, Math.min(25000, Number(input.weightKg))) : 1;
  const safeCount = Number.isFinite(Number(input.parcelCount)) ? Math.max(1, Math.min(1000, Math.round(Number(input.parcelCount)))) : 1;
  const safePrice = Number.isFinite(Number(input.priceMGA)) ? Math.max(0, Math.round(Number(input.priceMGA))) : 0;
  const safeDeclared = Number.isFinite(Number(input.declaredValueMGA)) ? Math.max(0, Number(input.declaredValueMGA)) : 0;
  const safePhoto =
    input.parcelPhotoDataUrl && input.parcelPhotoDataUrl.length <= 940000
      ? input.parcelPhotoDataUrl
      : '';

  const parcelDoc: Parcel = {
    trackingCode,
    originAgencyId: input.originAgency.id.slice(0, 64),
    originAgencyName: input.originAgency.name.slice(0, 120),
    destinationAgencyId: input.destinationAgency.id.slice(0, 64),
    destinationAgencyName: input.destinationAgency.name.slice(0, 120),
    currentAgencyId: input.originAgency.id.slice(0, 64),
    currentAgencyName: input.originAgency.name.slice(0, 120),
    senderName: input.senderName.trim().slice(0, 140),
    senderPhone: input.senderPhone.trim().slice(0, 40),
    recipientName: input.recipientName.trim().slice(0, 140),
    recipientPhone: input.recipientPhone.trim().slice(0, 40),
    deliveryAddress: input.deliveryAddress.trim().slice(0, 240),
    pickupPoint: input.pickupPoint.trim().slice(0, 140),
    contentDescription: input.contentDescription.trim().slice(0, 400),
    parcelCount: safeCount,
    weightKg: safeWeight,
    dimensions: input.dimensions.trim().slice(0, 64),
    declaredValueMGA: safeDeclared,
    fragile: Boolean(input.fragile),
    transportMode: String(input.transportMode || 'standard').slice(0, 64),
    priceMGA: safePrice,
    paymentMethod: String(input.paymentMethod || 'especes').slice(0, 64),
    paymentStatus: isStaffRole(actor.role, actor.permissions) ? input.paymentStatus : 'non_paye',
    receiptNumber,
    pickupCode,
    status,
    assignedAgentUid: actor.uid.slice(0, 128),
    assignedAgentName: actor.displayName.slice(0, 120),
    assignedVehicleId: (input.assignedVehicleId || '').slice(0, 64),
    assignedVehiclePlate: (input.assignedVehiclePlate || '').slice(0, 32),
    parcelPhotoDataUrl: safePhoto,
    internalComments: (input.internalComments || '').slice(0, 1000),
    disputeStatus: 'aucun',
    isArchived: false,
    ...(typeof input.photoCount === 'number' && input.photoCount > 0 ? { photoCount: Math.min(10000, Math.round(input.photoCount)) } : {}),
    createdByUid: actor.uid.slice(0, 128),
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

    // Non-blocking vault copy so an archive quirk never blocks parcel registration
    void recordToVault(
      'parcel',
      trackingCode,
      'create',
      parcelDoc as unknown as Record<string, unknown>,
      {
        actorUid: actor.uid,
        actorName: actor.displayName,
        summary: `${trackingCode} · ${parcelDoc.senderName} → ${parcelDoc.recipientName}`,
      }
    ).catch(() => {});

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

    const fullModifiedParcel = {
      ...(existingParcel as unknown as Record<string, unknown>),
      ...parcelUpdates,
    };
    const vaultParcel = buildVaultDoc(
      'parcel',
      existingParcel.trackingCode,
      'update',
      fullModifiedParcel,
      {
        actorUid: actor.uid,
        actorName: actor.displayName,
        summary: `${existingParcel.trackingCode} · ${input.senderName.trim()} → ${input.recipientName.trim()}`,
      }
    );
    if (vaultParcel) {
      batch.set(doc(db, 'vaultArchive', vaultParcel.id), vaultParcel);
    }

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

  const safeActorName = (actor.displayName || 'Agent').trim().slice(0, 120) || 'Agent';
  const safeActorRole = (actor.role || 'agent').trim().slice(0, 64) || 'agent';
  const safeAgencyName = (agency.name || 'Agence').trim().slice(0, 120) || 'Agence';
  const safeAgencyCity = (agency.city || 'Madagascar').trim().slice(0, 80) || 'Madagascar';
  const safeAgencyId = (agency.id || '').trim().slice(0, 64);
  const safeDevice = (actor.deviceInfo || 'Mobile Agent').trim().slice(0, 160) || 'Mobile Agent';
  const safeNote = (options.note || statusMeta.label).trim().slice(0, 500) || statusMeta.label;
  const safePublicNote = (options.note || `${statusMeta.label} (${safeAgencyCity})`).trim().slice(0, 300);
  const safeJustification = (options.justification || '').trim().slice(0, 500);

  const parcelUpdates: Record<string, unknown> = {
    status: newStatus,
    currentAgencyId: safeAgencyId,
    currentAgencyName: safeAgencyName,
    assignedAgentUid: actor.uid,
    assignedAgentName: safeActorName,
    updatedAt: serverTimestamp(),
  };

  if (options.vehicleId !== undefined) {
    parcelUpdates.assignedVehicleId = String(options.vehicleId || '').slice(0, 64);
    parcelUpdates.assignedVehiclePlate = String(options.vehiclePlate || '').slice(0, 32);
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
    statusLabel: statusMeta.label.slice(0, 120),
    currentCheckpoint: safeAgencyName,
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
    previousStatus: (parcel.status || '').slice(0, 40),
    newStatus,
    statusLabel: statusMeta.label.slice(0, 120),
    agencyId: safeAgencyId,
    agencyName: safeAgencyName,
    checkpointName: safeAgencyName,
    actorUid: actor.uid,
    actorName: safeActorName,
    actorRole: safeActorRole,
    vehicleId: String(options.vehicleId || parcel.assignedVehicleId || '').slice(0, 64),
    vehiclePlate: String(options.vehiclePlate || parcel.assignedVehiclePlate || '').slice(0, 32),
    scanMethod: options.scanMethod,
    justification: safeJustification,
    note: safeNote,
    deviceInfo: safeDevice,
    createdAt: serverTimestamp(),
  };

  const publicEventDoc: TrackingPublicEvent = {
    id: eventId,
    status: newStatus,
    statusLabel: statusMeta.label.slice(0, 120),
    checkpointName: safeAgencyName,
    note: safePublicNote,
    createdAt: serverTimestamp(),
  };

  const logDoc: ActivityLog = {
    id: logId,
    actorUid: actor.uid,
    actorName: safeActorName,
    actorRole: safeActorRole,
    action: `Scan ${options.scanMethod.toUpperCase()} -> ${statusMeta.shortLabel}`.slice(0, 120),
    targetCode: parcel.trackingCode.slice(0, 64),
    agencyId: safeAgencyId,
    deviceInfo: safeDevice,
    createdAt: serverTimestamp(),
  };

  const buildRepairedPublicDoc = (preservedCreatedAt?: unknown): TrackingPublic => {
    const originCity =
      (parcel.originAgencyName || safeAgencyCity)
        .replace(/^Agence\s+/i, '')
        .split('—')[0]
        .trim()
        .slice(0, 80) || safeAgencyCity;
    const destinationCity =
      (parcel.destinationAgencyName || safeAgencyCity)
        .replace(/^Agence\s+/i, '')
        .split('—')[0]
        .trim()
        .slice(0, 80) || safeAgencyCity;
    return {
      trackingCode: parcel.trackingCode,
      status: newStatus,
      statusLabel: statusMeta.label.slice(0, 120),
      originCity,
      destinationCity,
      currentCheckpoint: safeAgencyName,
      corridorProgress: statusMeta.progress,
      parcelCount: Math.max(1, Math.round(Number(parcel.parcelCount) || 1)),
      weightKg: Math.max(0.1, Number(parcel.weightKg) || 1),
      transportMode: parcel.transportMode || 'standard',
      fragile: Boolean(parcel.fragile),
      recipientInitials: toInitials(parcel.recipientName || 'Client'),
      paymentStatus: options.paymentStatus || parcel.paymentStatus || 'non_paye',
      hasDeliveryProof: Boolean(options.deliveryPhotoDataUrl || parcel.deliveryPhotoDataUrl),
      estimatedArrivalText:
        parcel.transportMode === 'express' ? 'Sous 18 à 24 heures' : 'Sous 24 à 48 heures',
      createdAt: preservedCreatedAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  };

  let publicExists = false;
  let existingPublicData: Record<string, unknown> | undefined;

  try {
    const parcelRef = doc(db, 'parcels', parcel.trackingCode);
    const parcelEventRef = doc(db, 'parcels', parcel.trackingCode, 'events', eventId);
    const publicRef = doc(db, 'trackingPublic', parcel.trackingCode);
    const publicEventRef = doc(db, 'trackingPublic', parcel.trackingCode, 'events', eventId);
    const logRef = doc(db, 'activityLogs', logId);

    const publicSnap = await getDoc(publicRef);
    publicExists = publicSnap.exists();
    existingPublicData = publicExists ? (publicSnap.data() as Record<string, unknown>) : undefined;

    const batch = writeBatch(db);
    batch.update(parcelRef, parcelUpdates);
    batch.set(parcelEventRef, eventDoc);

    if (publicExists) {
      batch.update(publicRef, publicUpdates);
    } else {
      batch.set(publicRef, buildRepairedPublicDoc());
    }

    batch.set(publicEventRef, publicEventDoc);
    batch.set(logRef, logDoc);

    try {
      await batch.commit();
    } catch (batchErr) {
      console.warn('Batch checkpoint update failed, attempting isolated step execution:', batchErr);

      try {
        await updateDoc(parcelRef, parcelUpdates);
      } catch (parcelErr) {
        const allowedKeys = new Set([
          'trackingCode', 'originAgencyId', 'originAgencyName', 'destinationAgencyId', 'destinationAgencyName',
          'currentAgencyId', 'currentAgencyName', 'senderName', 'senderPhone', 'recipientName', 'recipientPhone',
          'deliveryAddress', 'pickupPoint', 'contentDescription', 'parcelCount', 'weightKg', 'dimensions',
          'declaredValueMGA', 'fragile', 'transportMode', 'priceMGA', 'paymentMethod', 'paymentStatus',
          'receiptNumber', 'pickupCode', 'status', 'assignedAgentUid', 'assignedAgentName', 'assignedVehicleId',
          'assignedVehiclePlate', 'parcelPhotoDataUrl', 'deliveryPhotoDataUrl', 'recipientSignatureDataUrl',
          'internalComments', 'disputeStatus', 'isArchived', 'photoCount', 'createdByUid', 'createdAt', 'updatedAt',
        ]);
        const requiredKeys = [
          'trackingCode', 'originAgencyId', 'originAgencyName', 'destinationAgencyId', 'destinationAgencyName',
          'senderName', 'senderPhone', 'recipientName', 'recipientPhone', 'contentDescription',
          'parcelCount', 'weightKg', 'fragile', 'transportMode', 'priceMGA', 'paymentMethod',
          'paymentStatus', 'status', 'createdByUid', 'createdAt', 'updatedAt',
        ];
        let liveParcel: Record<string, unknown> = parcel as unknown as Record<string, unknown>;
        try {
          const freshSnap = await getDoc(parcelRef);
          if (freshSnap.exists()) {
            liveParcel = freshSnap.data() as Record<string, unknown>;
          }
        } catch {
          // fallback to passed parcel
        }
        let userSummary = 'user:unreadable';
        try {
          const userSnap = await getDoc(doc(db, 'users', actor.uid));
          if (userSnap.exists()) {
            const ud = userSnap.data() as Record<string, unknown>;
            const perms = Array.isArray(ud.permissions) ? ud.permissions.join(',') : 'none';
            userSummary = `user:role=${String(ud.role)},status=${String(ud.status)},perms=[${perms}]`;
          } else {
            userSummary = 'user:missing';
          }
        } catch (uErr) {
          userSummary = `user:err=${uErr instanceof Error ? uErr.message : String(uErr)}`;
        }

        const merged = { ...liveParcel, ...parcelUpdates };
        const extraKeys = Object.keys(merged).filter((k) => !allowedKeys.has(k));
        const missingKeys = requiredKeys.filter((k) => !(k in merged));
        const valueIssues: string[] = [];

        const checkStr = (key: string, maxLen: number, required = true, minLen = 0) => {
          const v = merged[key];
          if (!required && (v === undefined || v === null)) return;
          if (typeof v !== 'string') {
            valueIssues.push(`${key}:notStr(${v === null ? 'null' : typeof v})`);
            return;
          }
          if (v.length < minLen || v.length > maxLen) {
            valueIssues.push(`${key}:len=${v.length}`);
          }
        };

        checkStr('trackingCode', 32, true, 6);
        checkStr('originAgencyId', 64, true);
        checkStr('originAgencyName', 120, true);
        checkStr('destinationAgencyId', 64, true);
        checkStr('destinationAgencyName', 120, true);
        checkStr('currentAgencyId', 64, false);
        checkStr('currentAgencyName', 120, false);
        checkStr('senderName', 140, true);
        checkStr('senderPhone', 40, true);
        checkStr('recipientName', 140, true);
        checkStr('recipientPhone', 40, true);
        checkStr('deliveryAddress', 240, false);
        checkStr('pickupPoint', 140, false);
        checkStr('contentDescription', 400, true);
        checkStr('dimensions', 64, false);
        checkStr('transportMode', 64, true);
        checkStr('paymentMethod', 64, true);
        checkStr('receiptNumber', 64, false);
        checkStr('pickupCode', 12, false);
        checkStr('assignedAgentUid', 128, false);
        checkStr('assignedAgentName', 120, false);
        checkStr('assignedVehicleId', 64, false);
        checkStr('assignedVehiclePlate', 32, false);
        checkStr('parcelPhotoDataUrl', 950000, false);
        checkStr('deliveryPhotoDataUrl', 950000, false);
        checkStr('recipientSignatureDataUrl', 600000, false);
        checkStr('internalComments', 1000, false);
        checkStr('createdByUid', 128, true, 1);

        if (typeof merged.parcelCount !== 'number' || !Number.isFinite(merged.parcelCount) || merged.parcelCount < 1 || merged.parcelCount > 1000) {
          valueIssues.push(`parcelCount=${String(merged.parcelCount)}`);
        }
        if (typeof merged.weightKg !== 'number' || !Number.isFinite(merged.weightKg) || merged.weightKg <= 0 || merged.weightKg > 25000) {
          valueIssues.push(`weightKg=${String(merged.weightKg)}`);
        }
        if (merged.declaredValueMGA !== undefined && merged.declaredValueMGA !== null && (typeof merged.declaredValueMGA !== 'number' || !Number.isFinite(merged.declaredValueMGA) || merged.declaredValueMGA < 0)) {
          valueIssues.push(`declaredValueMGA=${String(merged.declaredValueMGA)}`);
        }
        if (typeof merged.fragile !== 'boolean') {
          valueIssues.push(`fragile=${typeof merged.fragile}`);
        }
        if (typeof merged.priceMGA !== 'number' || !Number.isFinite(merged.priceMGA) || merged.priceMGA < 0) {
          valueIssues.push(`priceMGA=${String(merged.priceMGA)}`);
        }
        if (!['paye', 'non_paye', 'partiel'].includes(String(merged.paymentStatus))) {
          valueIssues.push(`paymentStatus=${String(merged.paymentStatus)}`);
        }
        if (merged.disputeStatus !== undefined && merged.disputeStatus !== null && !['', 'aucun', 'ouvert', 'resolu'].includes(String(merged.disputeStatus))) {
          valueIssues.push(`disputeStatus=${String(merged.disputeStatus)}`);
        }
        if (merged.isArchived !== undefined && merged.isArchived !== null && typeof merged.isArchived !== 'boolean') {
          valueIssues.push(`isArchived=${typeof merged.isArchived}`);
        }
        if (merged.photoCount !== undefined && merged.photoCount !== null && (typeof merged.photoCount !== 'number' || !Number.isFinite(merged.photoCount) || merged.photoCount < 0 || merged.photoCount > 10000)) {
          valueIssues.push(`photoCount=${String(merged.photoCount)}`);
        }
        const ca = merged.createdAt as { seconds?: unknown; toDate?: unknown } | null | undefined;
        if (!ca || typeof ca !== 'object' || (typeof ca.seconds !== 'number' && typeof ca.toDate !== 'function')) {
          valueIssues.push(`createdAt=${ca === null ? 'null' : typeof ca}`);
        }

        const parcelShape = Object.fromEntries(
          Object.entries(merged).map(([k, v]) => [
            k,
            v === null
              ? 'null'
              : typeof v === 'string'
                ? `string(${v.length})`
                : typeof v,
          ])
        );
        console.error('Parcel update isolated failure:', {
          trackingCode: parcel.trackingCode,
          extraKeys,
          missingKeys,
          valueIssues,
          userSummary,
          parcelShape,
          parcelUpdateKeys: Object.keys(parcelUpdates),
        });
        const detail = [
          extraKeys.length ? `extra:[${extraKeys.join(',')}]` : '',
          missingKeys.length ? `missing:[${missingKeys.join(',')}]` : '',
          valueIssues.length ? `issues:[${valueIssues.join(',')}]` : '',
          !extraKeys.length && !missingKeys.length && !valueIssues.length ? userSummary : '',
        ]
          .filter(Boolean)
          .join(' ');
        const baseMsg = parcelErr instanceof Error ? parcelErr.message : String(parcelErr);
        handleFirestoreError(
          new Error(detail ? `${baseMsg} (${detail})` : baseMsg),
          OperationType.UPDATE,
          `parcels/${parcel.trackingCode}`
        );
      }

      try {
        await setDoc(parcelEventRef, eventDoc);
      } catch (evtErr) {
        handleFirestoreError(evtErr, OperationType.CREATE, `parcels/${parcel.trackingCode}/events/${eventId}`);
      }

      try {
        if (publicExists) {
          try {
            await updateDoc(publicRef, publicUpdates);
          } catch {
            await setDoc(publicRef, buildRepairedPublicDoc(existingPublicData?.createdAt));
          }
        } else {
          await setDoc(publicRef, buildRepairedPublicDoc());
        }
      } catch (pubErr) {
        console.error('TrackingPublic write isolated failure:', {
          trackingCode: parcel.trackingCode,
          publicExists,
          existingPublicKeys: existingPublicData ? Object.keys(existingPublicData) : [],
        });
        handleFirestoreError(pubErr, OperationType.UPDATE, `trackingPublic/${parcel.trackingCode}`);
      }

      try {
        await setDoc(publicEventRef, publicEventDoc);
      } catch (pubEvtErr) {
        handleFirestoreError(
          pubEvtErr,
          OperationType.CREATE,
          `trackingPublic/${parcel.trackingCode}/events/${eventId}`
        );
      }

      try {
        await setDoc(logRef, logDoc);
      } catch (logErr) {
        handleFirestoreError(logErr, OperationType.CREATE, `activityLogs/${logId}`);
      }
    }

    void recordToVault(
      'parcel_event',
      parcel.trackingCode,
      'update',
      eventDoc as unknown as Record<string, unknown>,
      {
        actorUid: actor.uid,
        actorName: safeActorName,
        summary: `${parcel.trackingCode} · ${statusMeta.shortLabel} @ ${safeAgencyName}`,
      }
    );

    void recordToVault(
      'parcel',
      parcel.trackingCode,
      'update',
      {
        ...(parcel as unknown as Record<string, unknown>),
        ...parcelUpdates,
      },
      {
        actorUid: actor.uid,
        actorName: safeActorName,
        summary: `${parcel.trackingCode} · Statut ${statusMeta.shortLabel}`,
      }
    );
  } catch (error) {
    console.error('updateParcelCheckpoint failed:', {
      trackingCode: parcel.trackingCode,
      currentStatus: parcel.status,
      newStatus,
      actorRole: safeActorRole,
      scanMethod: options.scanMethod,
      publicExists,
      parcelUpdateKeys: Object.keys(parcelUpdates),
      publicUpdateKeys: Object.keys(publicUpdates),
    });
    if (error instanceof Error && error.message.startsWith('{"error":')) {
      throw error;
    }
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
      const pRef = doc(db, 'parcels', trackingCode);
      const existingSnap = await getDoc(pRef);
      await updateDoc(pRef, {
        isArchived: true,
        updatedAt: serverTimestamp(),
      });
      const baseData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : { trackingCode };
      await recordToVault('parcel', trackingCode, 'update', { ...baseData, isArchived: true }, {
        actorUid: actor.uid,
        actorName: actor.displayName,
        summary: `Archivage colis ${trackingCode}`,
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
): Promise<string> {
  const id = makeId('LIT');
  try {
    const payload = {
      id,
      trackingCode: input.trackingCode.trim().toUpperCase(),
      reporterUid: uid,
      reporterName: input.reporterName.trim(),
      reporterPhone: input.reporterPhone.trim(),
      reason: input.reason.trim(),
      description: input.description.trim(),
      status: 'ouvert' as const,
    };
    await setDoc(doc(db, 'disputes', id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordToVault('dispute', id, 'create', payload, {
      actorUid: uid,
      actorName: payload.reporterName,
      summary: `Litige ${payload.trackingCode} : ${payload.reason}`,
    });
    return id;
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
    const disputeRef = doc(db, 'disputes', id);
    const existingSnap = await getDoc(disputeRef);
    const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};
    const payload = {
      id,
      status,
      resolutionNote: resolutionNote.trim(),
      resolvedByUid,
      ...(resolvedByName ? { resolvedByName: resolvedByName.trim() } : {}),
    };
    await updateDoc(disputeRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
    await recordToVault('dispute', id, 'update', { ...existingData, ...payload }, {
      actorUid: resolvedByUid,
      actorName: resolvedByName,
      summary: `Litige ${String(existingData.trackingCode || id)} -> ${status}`,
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
    await recordToVault('checkpoint', cp.id, isNew ? 'create' : 'update', payload, {
      summary: `#${payload.order} ${payload.name} (${payload.city})`,
    });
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
    const cleanNewPhotos = newPhotos.filter((item) => Boolean(item.dataUrl));
    const cleanRemoves = removedPhotoIds.filter(Boolean);
    const vaultBatchDoc =
      cleanNewPhotos.length > 0 || cleanRemoves.length > 0
        ? buildVaultDoc(
            'photo_batch',
            entityId,
            cleanRemoves.length > 0 ? 'update' : 'snapshot',
            {
              collection: col,
              entityId,
              addedPhotoCount: cleanNewPhotos.length,
              removedPhotoIdsCount: cleanRemoves.length,
              fileNames: cleanNewPhotos.slice(0, 25).map((p) => (p.fileName || 'photo.jpg').slice(0, 120)),
            },
            {
              actorUid: uploadedByUid,
              summary: `${cleanNewPhotos.length} photo(s) ajoutée(s)${cleanRemoves.length > 0 ? `, ${cleanRemoves.length} retirée(s) du site` : ''} sur ${col}/${entityId}`,
            }
          )
        : null;

    // Delete removed photos ONLY from live display subcollection (never from vaultArchive)
    for (let i = 0; i < cleanRemoves.length; i += 200) {
      const batch = writeBatch(db);
      cleanRemoves.slice(i, i + 200).forEach((rmId) => {
        batch.delete(doc(db, col, entityId, 'photos', rmId));
      });
      await batch.commit();
    }

    // Write new photos in small 8-item batches (stay well under Firestore 10 MiB batch payload limit)
    if (cleanNewPhotos.length === 0 && vaultBatchDoc) {
      await setDoc(doc(db, 'vaultArchive', vaultBatchDoc.id), vaultBatchDoc);
    }
    const PHOTO_CHUNK = 8;
    for (let i = 0; i < cleanNewPhotos.length; i += PHOTO_CHUNK) {
      const batch = writeBatch(db);
      if (i === 0 && vaultBatchDoc) {
        batch.set(doc(db, 'vaultArchive', vaultBatchDoc.id), vaultBatchDoc);
      }
      cleanNewPhotos.slice(i, i + PHOTO_CHUNK).forEach((item) => {
        const photoId = makeId('PHT');
        const photoDoc = {
          id: photoId,
          dataUrl: item.dataUrl,
          fileName: (item.fileName || 'photo.jpg').slice(0, 160),
          uploadedByUid,
          createdAt: serverTimestamp(),
        };
        batch.set(doc(db, col, entityId, 'photos', photoId), photoDoc);
        if (vaultBatchDoc) {
          batch.set(doc(db, 'vaultArchive', vaultBatchDoc.id, 'photos', photoId), photoDoc);
        }
      });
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

// --- Read-Only Protected Vault Queries (Super Admin Inspection) ---
export async function fetchVaultArchiveRecords(): Promise<VaultArchiveRecord[]> {
  try {
    const q = query(collection(db, 'vaultArchive'), orderBy('recordedAt', 'desc'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as VaultArchiveRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'vaultArchive');
  }
}

export async function fetchVaultArchivePhotos(recordId: string): Promise<EntityPhoto[]> {
  if (!recordId) return [];
  try {
    const q = query(
      collection(db, 'vaultArchive', recordId, 'photos'),
      orderBy('createdAt', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as EntityPhoto);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `vaultArchive/${recordId}/photos`);
  }
}

// --- Full Operational Data Purge (Live Display Collections ONLY; /vaultArchive is strictly untouched) ---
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

    // 1. Live Parcels + events + photos (vaultArchive remains completely protected)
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

    // 2. Live Agencies, vehicles, customers (+ their live photos)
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

    // 3. Live Tariffs, disputes, checkpoints, activityLogs, staffInvites, staffAliases
    for (const colName of ['tariffs', 'disputes', 'checkpoints', 'activityLogs', 'staffInvites', 'staffAliases'] as const) {
      totalDeleted += await deleteCollectionDocs([colName]);
    }

    // 4. Non-super-admin live users (+ their live photos)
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

export async function seedTestSampleData(actor: {
  uid: string;
  displayName: string;
  role: UserRole;
}): Promise<{ parcelsCreated: number; trackingCodes: string[] }> {
  // 1. Agencies (4 corridor stops if missing)
  let currentAgencies = await fetchAgencies();
  if (currentAgencies.length < 2) {
    const sampleAgencies: Array<Omit<Agency, 'createdAt' | 'updatedAt'>> = [
      {
        id: 'AG-TNR',
        code: 'TNR',
        name: 'Agence Antananarivo — Ambodivona',
        city: 'Antananarivo',
        corridorOrder: 1,
        address: 'Lot IVK 18 Ambodivona, Antananarivo 101',
        phone: '+261 34 11 220 01',
        openingHours: '07h00 – 18h00',
        openDays: 'Lun – Sam',
        managerName: 'Rabe Hery',
        isActive: true,
        isBlocked: false,
      },
      {
        id: 'AG-TMM',
        code: 'TMM',
        name: 'Agence Toamasina — Boulevard Joffre',
        city: 'Toamasina',
        corridorOrder: 2,
        address: 'Boulevard Joffre, Toamasina 501',
        phone: '+261 34 11 220 02',
        openingHours: '07h00 – 18h00',
        openDays: 'Lun – Sam',
        managerName: 'Rasoa Vololona',
        isActive: true,
        isBlocked: false,
      },
      {
        id: 'AG-SNI',
        code: 'SNI',
        name: 'Relais Soanierana-Ivongo',
        city: 'Soanierana-Ivongo',
        corridorOrder: 3,
        address: 'Près du débarcadère, Soanierana-Ivongo 515',
        phone: '+261 34 11 220 03',
        openingHours: '06h30 – 17h00',
        openDays: 'Lun – Sam',
        managerName: 'Andry Rakoto',
        isActive: true,
        isBlocked: false,
      },
      {
        id: 'AG-MNR',
        code: 'MNR',
        name: 'Agence Mananara Nord — Centre',
        city: 'Mananara Nord',
        corridorOrder: 4,
        address: 'Avenue de l’Indépendance, Mananara Nord 511',
        phone: '+261 34 11 220 04',
        openingHours: '07h00 – 17h30',
        openDays: 'Lun – Sam',
        managerName: 'Tsiry Randria',
        isActive: true,
        isBlocked: false,
      },
    ];
    for (const ag of sampleAgencies) {
      if (!currentAgencies.some((a) => a.id === ag.id)) {
        await saveAgency(ag, true);
      }
    }
    currentAgencies = await fetchAgencies();
  }

  const agTnr = currentAgencies[0];
  const agTmm = currentAgencies[Math.min(1, currentAgencies.length - 1)];
  const agSni = currentAgencies[Math.min(2, currentAgencies.length - 1)];
  const agMnr = currentAgencies[currentAgencies.length - 1];

  // 2. Checkpoints (4 corridor points if empty)
  const existingCheckpoints = await fetchCheckpoints();
  if (existingCheckpoints.length === 0) {
    const sampleCps: Array<Omit<Checkpoint, 'createdAt' | 'updatedAt'>> = [
      { id: 'CP-1', name: 'Départ Antananarivo', city: agTnr.city, subtitle: 'Enregistrement guichet', order: 1, agencyId: agTnr.id, isActive: true },
      { id: 'CP-2', name: 'Hub Toamasina', city: agTmm.city, subtitle: 'Tri & transit portuaire', order: 2, agencyId: agTmm.id, isActive: true },
      { id: 'CP-3', name: 'Relais Soanierana-Ivongo', city: agSni.city, subtitle: 'Passage bac & côtière', order: 3, agencyId: agSni.id, isActive: true },
      { id: 'CP-4', name: 'Arrivée Mananara Nord', city: agMnr.city, subtitle: 'Retrait ou livraison', order: 4, agencyId: agMnr.id, isActive: true },
    ];
    for (const cp of sampleCps) {
      await saveCheckpoint(cp, true);
    }
  }

  // 3. Tariffs (4 routes if empty)
  const existingTariffs = await fetchTariffs();
  if (existingTariffs.length === 0) {
    const sampleTariffs: Array<Omit<Tariff, 'updatedAt'>> = [
      {
        id: `TF-${agTnr.code}-${agTmm.code}`,
        originAgencyId: agTnr.id,
        destinationAgencyId: agTmm.id,
        label: `${agTnr.city} -> ${agTmm.city}`,
        basePriceMGA: 8000,
        pricePerKgMGA: 2500,
        pricePerVolumeM3MGA: 35000,
        expressMultiplier: 1.45,
        fragileSurchargeMGA: 3000,
        insuranceRatePercent: 1.5,
        promoDiscountPercent: 0,
        estimatedHours: 14,
        isActive: true,
      },
      {
        id: `TF-${agTnr.code}-${agMnr.code}`,
        originAgencyId: agTnr.id,
        destinationAgencyId: agMnr.id,
        label: `${agTnr.city} -> ${agMnr.city}`,
        basePriceMGA: 14000,
        pricePerKgMGA: 4500,
        pricePerVolumeM3MGA: 55000,
        expressMultiplier: 1.45,
        fragileSurchargeMGA: 5000,
        insuranceRatePercent: 1.5,
        promoDiscountPercent: 0,
        estimatedHours: 36,
        isActive: true,
      },
      {
        id: `TF-${agTmm.code}-${agMnr.code}`,
        originAgencyId: agTmm.id,
        destinationAgencyId: agMnr.id,
        label: `${agTmm.city} -> ${agMnr.city}`,
        basePriceMGA: 10000,
        pricePerKgMGA: 3200,
        pricePerVolumeM3MGA: 40000,
        expressMultiplier: 1.4,
        fragileSurchargeMGA: 4000,
        insuranceRatePercent: 1.5,
        promoDiscountPercent: 0,
        estimatedHours: 20,
        isActive: true,
      },
      {
        id: `TF-${agSni.code}-${agMnr.code}`,
        originAgencyId: agSni.id,
        destinationAgencyId: agMnr.id,
        label: `${agSni.city} -> ${agMnr.city}`,
        basePriceMGA: 6000,
        pricePerKgMGA: 2000,
        pricePerVolumeM3MGA: 25000,
        expressMultiplier: 1.35,
        fragileSurchargeMGA: 2500,
        insuranceRatePercent: 1,
        promoDiscountPercent: 0,
        estimatedHours: 8,
        isActive: true,
      },
    ];
    for (const tf of sampleTariffs) {
      await saveTariff(tf, true);
    }
  }

  // 4. Vehicles (4 test vehicles if < 4)
  const existingVehicles = await fetchVehicles();
  if (existingVehicles.length < 4) {
    const sampleVehicles: Array<Omit<Vehicle, 'createdAt' | 'updatedAt'>> = [
      { id: makeId('VH'), plateNumber: '4821 TBF', model: 'Mercedes Sprinter 4x4', type: 'sprinter', capacityKg: 1800, driverName: 'Jean-Marc', driverPhone: '+261 34 45 100 11', currentAgencyId: agTnr.id, nextAgencyId: agTmm.id, status: 'in_transit', gpsDeviceId: 'GPS-TC-101', isActive: true },
      { id: makeId('VH'), plateNumber: '7190 TAD', model: 'Isuzu NPR 5T', type: 'truck', capacityKg: 5000, driverName: 'Fidy Rakoto', driverPhone: '+261 34 45 100 22', currentAgencyId: agTmm.id, nextAgencyId: agMnr.id, status: 'at_agency', gpsDeviceId: 'GPS-TC-102', isActive: true },
      { id: makeId('VH'), plateNumber: 'VED-304', model: 'Vedette Rapide Soanierana', type: 'boat', capacityKg: 1200, driverName: 'Capt. Jocelyn', driverPhone: '+261 34 45 100 33', currentAgencyId: agSni.id, nextAgencyId: agMnr.id, status: 'in_transit', gpsDeviceId: 'GPS-TC-103', isActive: true },
      { id: makeId('VH'), plateNumber: '2205 TAB', model: 'Toyota Hiace Fourgon', type: 'van', capacityKg: 1100, driverName: 'Tahina Solo', driverPhone: '+261 34 45 100 44', currentAgencyId: agMnr.id, status: 'at_agency', gpsDeviceId: 'GPS-TC-104', isActive: true },
    ];
    for (const v of sampleVehicles.slice(0, 4 - existingVehicles.length)) {
      await saveVehicle(v, true);
    }
  }

  // 5. Customers (4 test customers if < 4)
  const existingCustomers = await fetchCustomers();
  if (existingCustomers.length < 4) {
    const sampleCustomers: Array<Omit<Customer, 'createdAt' | 'updatedAt'>> = [
      { id: makeId('CUS'), fullName: 'Nirina Rasoanantenaina', phone: '+261 34 21 501 10', email: 'nirina.r@example.mg', address: 'Analakely, Antananarivo', totalParcels: 2, isBlocked: false, notes: 'Client régulier pièces détachées' },
      { id: makeId('CUS'), fullName: 'Mamy Andriantsoa', phone: '+261 32 45 612 20', email: 'mamy.a@example.mg', address: 'Tanambao V, Toamasina', totalParcels: 1, isBlocked: false, notes: 'Livraison boutique centre-ville' },
      { id: makeId('CUS'), fullName: 'Bodo Ravoniarisoa', phone: '+261 33 78 903 30', address: 'Bazar Be, Mananara Nord', totalParcels: 2, isBlocked: false, notes: 'Prévenir par appel avant retrait' },
      { id: makeId('CUS'), fullName: 'Haja Razafindrabe', phone: '+261 34 89 415 40', address: 'Soanierana-Ivongo Centre', totalParcels: 1, isBlocked: false, notes: 'Produits secs & emballage carton' },
    ];
    for (const c of sampleCustomers.slice(0, 4 - existingCustomers.length)) {
      await saveCustomer(c, true);
    }
  }

  // 6. Staff / Agents (4 test agents if < 4 non-super-admin users)
  const existingUsers = await fetchUsers();
  if (existingUsers.length < 4) {
    const sampleAgents: Array<Omit<UserProfile, 'uid' | 'createdAt' | 'updatedAt'>> = [
      { email: 'agent.tana@tanacolis.mg', displayName: 'Koto Ravelo (Agent Tana)', phone: '+261 34 60 111 01', role: 'agent', agencyId: agTnr.id, agencyName: agTnr.name, status: 'active', pinCode: '1234', badgeNumber: 'AGT-TNR-01', jobTitle: 'Agent de quai' },
      { email: 'agent.tmm@tanacolis.mg', displayName: 'Miora Lala (Agent Toamasina)', phone: '+261 34 60 111 02', role: 'agency_manager', agencyId: agTmm.id, agencyName: agTmm.name, status: 'active', pinCode: '2345', badgeNumber: 'MGR-TMM-02', jobTitle: 'Responsable hub Toamasina' },
      { email: 'chauffeur.rn5@tanacolis.mg', displayName: 'Jean-Marc (Chauffeur)', phone: '+261 34 60 111 03', role: 'driver', agencyId: agTmm.id, agencyName: agTmm.name, status: 'active', pinCode: '3456', badgeNumber: 'DRV-03', jobTitle: 'Chauffeur poids lourd' },
      { email: 'livreur.mnr@tanacolis.mg', displayName: 'Sitraka Paul (Livreur Mananara)', phone: '+261 34 60 111 04', role: 'courier', agencyId: agMnr.id, agencyName: agMnr.name, status: 'active', pinCode: '4567', badgeNumber: 'COU-MNR-04', jobTitle: 'Livreur final' },
    ];
    for (const ag of sampleAgents.slice(0, Math.max(0, 4 - existingUsers.length))) {
      await createUserProfileAdmin(ag);
    }
  }

  // 7. Create 5 realistic test parcels at different corridor stages
  const parcelSpecs: Array<{
    origin: Agency;
    dest: Agency;
    senderName: string;
    senderPhone: string;
    recipientName: string;
    recipientPhone: string;
    deliveryAddress: string;
    content: string;
    count: number;
    weightKg: number;
    dims: string;
    fragile: boolean;
    mode: TransportMode;
    priceMGA: number;
    payMethod: PaymentMethod;
    payStatus: PaymentStatus;
    targetStatus: ParcelStatus;
    checkpointAgency: Agency;
    note: string;
  }> = [
    {
      origin: agTnr,
      dest: agTmm,
      senderName: 'Nirina Rasoanantenaina',
      senderPhone: '+261 34 21 501 10',
      recipientName: 'Mamy Andriantsoa',
      recipientPhone: '+261 32 45 612 20',
      deliveryAddress: 'Tanambao V, Toamasina',
      content: 'Pièces mécaniques moto',
      count: 1,
      weightKg: 4.5,
      dims: '40x30x25',
      fragile: false,
      mode: 'standard',
      priceMGA: 19250,
      payMethod: 'mvola',
      payStatus: 'paye',
      targetStatus: 'enregistre',
      checkpointAgency: agTnr,
      note: 'Enregistré au guichet Ambodivona',
    },
    {
      origin: agTnr,
      dest: agMnr,
      senderName: 'Nirina Rasoanantenaina',
      senderPhone: '+261 34 21 501 10',
      recipientName: 'Bodo Ravoniarisoa',
      recipientPhone: '+261 33 78 903 30',
      deliveryAddress: 'Bazar Be, Mananara Nord',
      content: 'Matériel informatique & imprimante',
      count: 2,
      weightKg: 12,
      dims: '55x45x40',
      fragile: true,
      mode: 'express',
      priceMGA: 103750,
      payMethod: 'orange_money',
      payStatus: 'paye',
      targetStatus: 'en_transit',
      checkpointAgency: agTnr,
      note: 'Chargé dans le Sprinter 4821 TBF vers Toamasina',
    },
    {
      origin: agTnr,
      dest: agMnr,
      senderName: 'Haja Razafindrabe',
      senderPhone: '+261 34 89 415 40',
      recipientName: 'Bodo Ravoniarisoa',
      recipientPhone: '+261 33 78 903 30',
      deliveryAddress: 'Centre-ville Mananara Nord',
      content: 'Cartons de produits alimentaires secs',
      count: 3,
      weightKg: 18,
      dims: '60x50x45',
      fragile: false,
      mode: 'fret',
      priceMGA: 80750,
      payMethod: 'cash',
      payStatus: 'non_paye',
      targetStatus: 'arrive_toamasina',
      checkpointAgency: agTmm,
      note: 'Arrivé au hub de Toamasina, en attente embarquement nord',
    },
    {
      origin: agTmm,
      dest: agMnr,
      senderName: 'Mamy Andriantsoa',
      senderPhone: '+261 32 45 612 20',
      recipientName: 'Tsiry Randria',
      recipientPhone: '+261 34 11 220 04',
      deliveryAddress: 'Avenue de l’Indépendance, Mananara',
      content: 'Fournitures scolaires et papeterie',
      count: 2,
      weightKg: 9.5,
      dims: '45x35x30',
      fragile: false,
      mode: 'standard',
      priceMGA: 40400,
      payMethod: 'mvola',
      payStatus: 'paye',
      targetStatus: 'en_route_mananara',
      checkpointAgency: agSni,
      note: 'Passé Soanierana-Ivongo, en route vers Mananara Nord',
    },
    {
      origin: agTnr,
      dest: agTmm,
      senderName: 'Koto Ravelo',
      senderPhone: '+261 34 60 111 01',
      recipientName: 'Rasoa Vololona',
      recipientPhone: '+261 34 11 220 02',
      deliveryAddress: 'Boulevard Joffre, Toamasina',
      content: 'Documents administratifs & colis urgent',
      count: 1,
      weightKg: 2.5,
      dims: '30x25x15',
      fragile: true,
      mode: 'express',
      priceMGA: 23600,
      payMethod: 'airtel_money',
      payStatus: 'paye',
      targetStatus: 'livre',
      checkpointAgency: agTmm,
      note: 'Colis remis au destinataire avec signature',
    },
  ];

  const trackingCodes: string[] = [];
  for (const spec of parcelSpecs) {
    const created = await createParcel(
      {
        originAgency: spec.origin,
        destinationAgency: spec.dest,
        senderName: spec.senderName,
        senderPhone: spec.senderPhone,
        recipientName: spec.recipientName,
        recipientPhone: spec.recipientPhone,
        deliveryAddress: spec.deliveryAddress,
        pickupPoint: spec.dest.name,
        contentDescription: spec.content,
        parcelCount: spec.count,
        weightKg: spec.weightKg,
        dimensions: spec.dims,
        declaredValueMGA: 250000,
        fragile: spec.fragile,
        transportMode: spec.mode,
        priceMGA: spec.priceMGA,
        paymentMethod: spec.payMethod,
        paymentStatus: spec.payStatus,
        internalComments: 'Donnée de test générée pour vérification',
      },
      { ...actor, deviceInfo: 'Console Admin (Test)' }
    );
    trackingCodes.push(created.trackingCode);

    if (spec.targetStatus !== 'enregistre') {
      await updateParcelCheckpoint(
        created,
        spec.targetStatus,
        {
          id: spec.checkpointAgency.id,
          name: spec.checkpointAgency.name,
          city: spec.checkpointAgency.city,
        },
        { ...actor, deviceInfo: 'Console Admin (Test)' },
        {
          scanMethod: 'admin_override',
          note: spec.note,
          justification: 'Progression test',
        }
      );
    }
  }

  return { parcelsCreated: trackingCodes.length, trackingCodes };
}

// --- Custom Admin Catalog Options (Transport Modes, Payment Methods, Roles, Vehicle Types) ---
export function slugifyOptionCode(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || `opt_${Date.now().toString(36)}`
  );
}

export async function fetchCatalogOptions(): Promise<CatalogOption[]> {
  try {
    const q = query(collection(db, 'catalogOptions'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CatalogOption);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'catalogOptions');
  }
}

export async function saveCatalogOption(input: {
  category: CatalogOptionCategory;
  label: string;
  code?: string;
  description?: string;
  baseTemplate?: string;
  multiplier?: number;
  permissions?: Permission[];
  isActive?: boolean;
}): Promise<CatalogOption> {
  const cleanLabel = input.label.trim().slice(0, 100);
  const rawCode = input.code ? slugifyOptionCode(input.code) : slugifyOptionCode(cleanLabel);
  const code = rawCode.length >= 2 ? rawCode : `${rawCode}_opt`;
  const id = `${input.category}__${code}`;

  const ref = doc(db, 'catalogOptions', id);
  const existingSnap = await getDoc(ref);
  const isNew = !existingSnap.exists();
  const existingData = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};

  const payload: Omit<CatalogOption, 'createdAt' | 'updatedAt'> = {
    id,
    category: input.category,
    code,
    label: cleanLabel,
    ...(input.description?.trim() ? { description: input.description.trim().slice(0, 200) } : {}),
    ...(input.baseTemplate ? { baseTemplate: input.baseTemplate } : {}),
    ...(typeof input.multiplier === 'number' && Number.isFinite(input.multiplier)
      ? { multiplier: Math.min(20, Math.max(0.1, input.multiplier)) }
      : {}),
    ...(input.permissions !== undefined ? { permissions: input.permissions.slice(0, 20) } : {}),
    isActive: input.isActive !== false,
  };

  try {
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
    await recordToVault(
      'catalog_option',
      id,
      isNew ? 'create' : 'update',
      {
        ...existingData,
        ...payload,
      } as Record<string, unknown>,
      {
        summary: `${input.category} · ${cleanLabel} (${code})${payload.isActive ? '' : ' [Masqué du site]'}`,
      }
    );
    return { ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `catalogOptions/${id}`);
  }
}

export async function deleteCatalogOption(
  optionId: string,
  removedSummary?: { category: CatalogOptionCategory; code: string; label: string }
): Promise<void> {
  try {
    const ref = doc(db, 'catalogOptions', optionId);
    const snap = await getDoc(ref);
    const prevData = snap.exists() ? (snap.data() as Record<string, unknown>) : removedSummary || { id: optionId };
    await deleteDoc(ref);
    await recordToVault('catalog_option', optionId, 'snapshot', {
      ...prevData,
      deletedFromSiteDisplay: true,
    }, {
      summary: `Suppression de l'affichage : ${removedSummary?.label || String(prevData.label || optionId)}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `catalogOptions/${optionId}`);
  }
}

