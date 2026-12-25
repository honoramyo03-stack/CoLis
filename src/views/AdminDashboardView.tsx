import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Building2,
  Calendar,
  Camera,
  Check,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  Link2,
  Lock,
  MapPin,
  MessageSquare,
  Package,
  Plus,
  Power,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Truck,
  Unlock,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AdaptiveChoiceField } from '../components/AdaptiveChoiceField';
import { AdminExtensionsPanel } from '../components/AdminExtensionsPanel';
import { AuthChoicePanel } from '../components/LoginModal';
import { MadagascarCitySelect } from '../components/MadagascarCitySelect';
import { MultiPhotoUploader, PendingPhotoItem } from '../components/MultiPhotoUploader';
import { ParcelLabelModal } from '../components/ParcelLabelModal';
import { ParcelMovementsPrintModal } from '../components/ParcelMovementsPrintModal';
import { useAuth } from '../contexts/AuthContext';
import { NotificationTone, useNotification } from '../contexts/NotificationContext';
import { isFirestoreOfflineError } from '../lib/firebase';
import { fetchDisputePhotos } from '../services/extensionsService';
import {
  archiveOrDeleteParcel,
  createParcel,
  createUserProfileAdmin,
  deleteAgency,
  deleteCatalogOption,
  deleteCheckpoint,
  deleteCustomer,
  deleteTariff,
  deleteUserProfileAdmin,
  deleteVehicle,
  fetchActivityLogs,
  fetchAgencies,
  fetchCheckpoints,
  fetchCustomers,
  fetchDisputes,
  fetchEntityPhotos,
  fetchParcelEvents,
  fetchParcels,
  fetchPortalAccessList,
  fetchTariffs,
  fetchUsers,
  fetchVaultArchivePhotos,
  fetchVaultArchiveRecords,
  fetchVehicles,
  purgeAllOperationalData,
  saveAgency,
  saveCatalogOption,
  saveCheckpoint,
  saveCustomer,
  savePortalAccess,
  saveTariff,
  saveVehicle,
  seedTestSampleData,
  syncEntityPhotos,
  updateDisputeStatus,
  updateParcelCheckpoint,
  updateParcelDetailsAdmin,
  updateUserProfileAdmin,
} from '../services/logisticsService';
import {
  subscribeActivityLogs,
  subscribeAgencies,
  subscribeCheckpoints,
  subscribeDisputes,
  subscribeParcelEvents,
  subscribeStaffParcels,
  subscribeTariffs,
  subscribeVehicles,
} from '../services/realtimeService';
import {
  ActivityLog,
  Agency,
  CatalogOptionCategory,
  Checkpoint,
  Customer,
  Dispute,
  EntityPhoto,
  ManageableCatalogItem,
  PARCEL_STATUS_META,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PERMISSION_LABELS,
  Parcel,
  ParcelEvent,
  ParcelStatus,
  PaymentMethod,
  PaymentStatus,
  Permission,
  PhotoEntityCollection,
  PortalAccess,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  TRANSPORT_MODE_LABELS,
  Tariff,
  TransportMode,
  UserProfile,
  UserRole,
  VEHICLE_TYPE_LABELS,
  VaultArchiveRecord,
  VaultEntityType,
  Vehicle,
  buildManageableOptionList,
  buildMergedOptionList,
  calculateTariffPrice,
  formatDateTime,
  formatDateTimeWithSeconds,
  formatMGA,
  getRoleDefaultPermissions,
  hasPermission,
  isAdminRole,
  resolveOptionLabel,
} from '../types/logistics';
import { downloadAdminReportPdf, downloadCashClosurePdf } from '../utils/pdfExport';
import { downloadCahierDesChargesPdf } from '../utils/cahierDesChargesPdf';
import {
  buildParcelAlertMessage,
  buildSmsUrl,
  buildWhatsAppUrl,
} from '../utils/clientAlert';
import { navigateWithHistory, URL_SYNC_EVENT } from '../utils/historyNav';
import { buildRoutePreviewStops } from '../utils/transitRoute';

type AdminSection =
  | 'dashboard'
  | 'parcels'
  | 'extensions'
  | 'agents'
  | 'agencies'
  | 'vehicles'
  | 'customers'
  | 'tariffs'
  | 'lists'
  | 'reports';

const VALID_ADMIN_SECTIONS: readonly AdminSection[] = [
  'dashboard',
  'parcels',
  'extensions',
  'agents',
  'agencies',
  'vehicles',
  'customers',
  'tariffs',
  'lists',
  'reports',
];

function readAdminSectionFromUrl(): AdminSection {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = new URLSearchParams(window.location.search).get('section');
  return VALID_ADMIN_SECTIONS.includes(raw as AdminSection) ? (raw as AdminSection) : 'dashboard';
}

export function AdminDashboardView() {
  const {
    firebaseUser,
    profile,
    effectiveRole,
    effectivePermissions,
    setPreviewRole,
    setPreviewAgencyId,
    catalogOptions,
    refreshCatalogOptions,
  } = useAuth();
  const { pushNotification } = useNotification();
  const [section, setSection] = useState<AdminSection>(() => readAdminSectionFromUrl());
  const [loading, setLoading] = useState(false);

  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [disputePhotosMap, setDisputePhotosMap] = useState<Record<string, EntityPhoto[]>>({});
  const [loadingDisputePhotosId, setLoadingDisputePhotosId] = useState<string | null>(null);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [portalAccessList, setPortalAccessList] = useState<PortalAccess[]>([]);
  const [copiedPortalId, setCopiedPortalId] = useState<string | null>(null);

  // Full database purge confirmation & read-only protected vault inspection
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [purgingData, setPurgingData] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [vaultRecords, setVaultRecords] = useState<VaultArchiveRecord[]>([]);
  const [loadingVault, setLoadingVault] = useState(false);
  const [vaultFilter, setVaultFilter] = useState<'all' | VaultEntityType>('all');
  const [vaultExpandedId, setVaultExpandedId] = useState<string | null>(null);
  const [vaultPhotosByRecord, setVaultPhotosByRecord] = useState<Record<string, EntityPhoto[]>>({});
  const [loadingVaultPhotosId, setLoadingVaultPhotosId] = useState<string | null>(null);

  // Multi-photo uploader shared modal state
  const [modalExistingPhotos, setModalExistingPhotos] = useState<EntityPhoto[]>([]);
  const [modalPendingPhotos, setModalPendingPhotos] = useState<PendingPhotoItem[]>([]);
  const [modalRemovedPhotoIds, setModalRemovedPhotoIds] = useState<string[]>([]);
  const [loadingModalPhotos, setLoadingModalPhotos] = useState(false);
  const [savingWithPhotos, setSavingWithPhotos] = useState(false);

  // Parcel filters & drawer
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [destFilter, setDestFilter] = useState<string>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedParcel, setSelectedParcel] = useState<Parcel | null>(null);
  const [selectedEvents, setSelectedEvents] = useState<ParcelEvent[]>([]);
  const [selectedParcelPhotos, setSelectedParcelPhotos] = useState<EntityPhoto[]>([]);
  const [labelParcel, setLabelParcel] = useState<Parcel | null>(null);
  const [printMovementsParcel, setPrintMovementsParcel] = useState<{
    parcel: Parcel;
    events: ParcelEvent[];
  } | null>(null);

  // Manual status / checkpoint override
  const [overrideStatus, setOverrideStatus] = useState<ParcelStatus>('en_transit');
  const [overrideAgencyId, setOverrideAgencyId] = useState('');
  const [overrideCheckpointMode, setOverrideCheckpointMode] = useState<string>('__agency__');
  const [overrideCustomCheckpoint, setOverrideCustomCheckpoint] = useState('');
  const [overrideJustification, setOverrideJustification] = useState('');
  const [notifResult, setNotifResult] = useState<{
    preview: string;
    waLink?: string;
    smsLink?: string;
  } | null>(null);
  const [mmResult, setMmResult] = useState<string | null>(null);

  // Create / Edit Parcel Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingParcel, setEditingParcel] = useState<Parcel | null>(null);
  const [cOrigin, setCOrigin] = useState('antananarivo');
  const [cDest, setCDest] = useState('mananara_nord');
  const [cSender, setCSender] = useState('');
  const [cSenderPhone, setCSenderPhone] = useState('');
  const [cRecipient, setCRecipient] = useState('');
  const [cRecipientPhone, setCRecipientPhone] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cPickup, setCPickup] = useState('');
  const [cContent, setCContent] = useState('');
  const [cCount, setCCount] = useState(1);
  const [cWeight, setCWeight] = useState(5);
  const [cDims, setCDims] = useState('40x30x25');
  const [cDeclared, setCDeclared] = useState(0);
  const [cFragile, setCFragile] = useState(false);
  const [cMode, setCMode] = useState<TransportMode>('standard');
  const [cPayMethod, setCPayMethod] = useState<PaymentMethod>('especes');
  const [cPayStatus, setCPayStatus] = useState<PaymentStatus>('paye');
  const [cVehicleId, setCVehicleId] = useState('');
  const [cComments, setCComments] = useState('');
  const [cPhoto, setCPhoto] = useState('');

  // Quick add / edit Vehicle
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [newVehiclePlate, setNewVehiclePlate] = useState('');
  const [newVehicleModel, setNewVehicleModel] = useState('');
  const [newVehicleType, setNewVehicleType] = useState<Vehicle['type']>('fourgon');
  const [newVehicleCap, setNewVehicleCap] = useState(2500);
  const [newVehicleDriver, setNewVehicleDriver] = useState('');
  const [newVehiclePhone, setNewVehiclePhone] = useState('');
  const [newVehicleGps, setNewVehicleGps] = useState('');
  const [confirmDeleteVehicleId, setConfirmDeleteVehicleId] = useState<string | null>(null);

  // Checkpoints CRUD state
  const [showCheckpointModal, setShowCheckpointModal] = useState(false);
  const [editingCheckpoint, setEditingCheckpoint] = useState<Checkpoint | null>(null);
  const [cpName, setCpName] = useState('');
  const [cpCity, setCpCity] = useState('');
  const [cpSubtitle, setCpSubtitle] = useState('');
  const [cpOrder, setCpOrder] = useState(1);
  const [cpAgencyId, setCpAgencyId] = useState('');
  const [cpActive, setCpActive] = useState(true);
  const [confirmDeleteCheckpointId, setConfirmDeleteCheckpointId] = useState<string | null>(null);

  // Agencies CRUD state
  const [agencySearch, setAgencySearch] = useState('');
  const [showAgencyModal, setShowAgencyModal] = useState(false);
  const [editingAgency, setEditingAgency] = useState<Agency | null>(null);
  const [agencyCode, setAgencyCode] = useState('');
  const [agencyName, setAgencyName] = useState('');
  const [agencyCity, setAgencyCity] = useState('');
  const [agencyOrder, setAgencyOrder] = useState(1);
  const [agencyAddress, setAgencyAddress] = useState('');
  const [agencyPhone, setAgencyPhone] = useState('');
  const [agencyHours, setAgencyHours] = useState('07h00 – 17h30');
  const [agencyDays, setAgencyDays] = useState('Lun – Sam');
  const [agencyManagerName, setAgencyManagerName] = useState('');
  const [agencyActive, setAgencyActive] = useState(true);
  const [agencyBlocked, setAgencyBlocked] = useState(false);
  const [agencyBlockReason, setAgencyBlockReason] = useState('');
  const [confirmDeleteAgencyId, setConfirmDeleteAgencyId] = useState<string | null>(null);

  // Customers CRUD state
  const [custSearch, setCustSearch] = useState('');
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custNotes, setCustNotes] = useState('');
  const [custBlocked, setCustBlocked] = useState(false);
  const [custBlockReason, setCustBlockReason] = useState('');
  const [confirmDeleteCustId, setConfirmDeleteCustId] = useState<string | null>(null);

  // Agents & Users CRUD + Role Simulation state
  const [agentSearch, setAgentSearch] = useState('');
  const [simRoleSelect, setSimRoleSelect] = useState<UserRole>('agent');
  const [simAgencySelect, setSimAgencySelect] = useState<string>('antananarivo');
  const [showAgentModal, setShowAgentModal] = useState(false);
  const [editingAgent, setEditingAgent] = useState<UserProfile | null>(null);
  const [agDisplayName, setAgDisplayName] = useState('');
  const [agEmail, setAgEmail] = useState('');
  const [agPhone, setAgPhone] = useState('');
  const [agRole, setAgRole] = useState<UserRole>('agent');
  const [agAgencyId, setAgAgencyId] = useState('antananarivo');
  const [agStatus, setAgStatus] = useState<UserProfile['status']>('active');
  const [agPinCode, setAgPinCode] = useState('');
  const [agBadgeNumber, setAgBadgeNumber] = useState('');
  const [agJobTitle, setAgJobTitle] = useState('');
  const [agAddress, setAgAddress] = useState('');
  const [agNotes, setAgNotes] = useState('');
  const [agPassword, setAgPassword] = useState('');
  const [agShowPassword, setAgShowPassword] = useState(false);
  const [agPermissions, setAgPermissions] = useState<Permission[]>(ROLE_PERMISSIONS.agent);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Tariffs multi-grid CRUD + inline validation drafts
  const [tariffDrafts, setTariffDrafts] = useState<Record<string, Tariff>>({});
  const [showTariffModal, setShowTariffModal] = useState(false);
  const [editingTariff, setEditingTariff] = useState<Tariff | null>(null);
  const [tfOrigin, setTfOrigin] = useState('antananarivo');
  const [tfDest, setTfDest] = useState('mananara_nord');
  const [tfLabel, setTfLabel] = useState('');
  const [tfBase, setTfBase] = useState(10000);
  const [tfPerKg, setTfPerKg] = useState(3000);
  const [tfPerVol, setTfPerVol] = useState(45000);
  const [tfExpressMult, setTfExpressMult] = useState(1.45);
  const [tfFragile, setTfFragile] = useState(3500);
  const [tfInsurance, setTfInsurance] = useState(1.5);
  const [tfPromo, setTfPromo] = useState(0);
  const [tfHours, setTfHours] = useState(24);
  const [tfActive, setTfActive] = useState(true);
  const [confirmDeleteTariffId, setConfirmDeleteTariffId] = useState<string | null>(null);

  // Report, Cash Tracking & Dispute text reply drafts
  const [repAgency, setRepAgency] = useState('all');
  const [repDest, setRepDest] = useState('all');
  const [repDays, setRepDays] = useState<number>(30);
  const [cashPeriod, setCashPeriod] = useState<'today' | 'yesterday' | '7d' | '30d' | 'custom'>('today');
  const [cashCustomDate, setCashCustomDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [cashAgencyId, setCashAgencyId] = useState<string>('all');
  const [disputeReplyDrafts, setDisputeReplyDrafts] = useState<Record<string, string>>({});

  // Custom catalog options inline & management state (transport modes, payment methods, roles, vehicle types)
  const [newCatalogCategory, setNewCatalogCategory] = useState<CatalogOptionCategory>('transport_mode');
  const [newCatalogLabel, setNewCatalogLabel] = useState('');
  const [newCatalogMultiplier, setNewCatalogMultiplier] = useState(1);
  const [newCatalogBaseRole, setNewCatalogBaseRole] = useState('agent');
  const [newCatalogPerms, setNewCatalogPerms] = useState<Permission[]>(ROLE_PERMISSIONS.agent);
  const [savingCatalog, setSavingCatalog] = useState(false);

  // Full inline edit / delete state for catalog manager card
  const [editingCatalogItem, setEditingCatalogItem] = useState<ManageableCatalogItem | null>(null);
  const [editCatalogLabel, setEditCatalogLabel] = useState('');
  const [editCatalogMultiplier, setEditCatalogMultiplier] = useState(1);
  const [editCatalogBaseRole, setEditCatalogBaseRole] = useState('agent');
  const [editCatalogPerms, setEditCatalogPerms] = useState<Permission[]>(ROLE_PERMISSIONS.agent);
  const [seedingTestData, setSeedingTestData] = useState(false);

  const canAccessAdmin =
    isAdminRole(effectiveRole, catalogOptions, effectivePermissions) &&
    hasPermission(effectiveRole, 'view_admin_dashboard', catalogOptions, effectivePermissions);

  const notify = (msg: string, tone: NotificationTone = 'success') => {
    pushNotification(msg, tone);
  };

  const resetModalPhotos = () => {
    setModalExistingPhotos([]);
    setModalPendingPhotos([]);
    setModalRemovedPhotoIds([]);
    setLoadingModalPhotos(false);
  };

  const loadModalPhotos = (col: PhotoEntityCollection, entityId: string) => {
    resetModalPhotos();
    setLoadingModalPhotos(true);
    void fetchEntityPhotos(col, entityId)
      .then((list) => setModalExistingPhotos(list))
      .catch(() => setModalExistingPhotos([]))
      .finally(() => setLoadingModalPhotos(false));
  };

  const syncModalPhotosIfNeeded = async (col: PhotoEntityCollection, entityId: string) => {
    if (!firebaseUser) return;
    if (modalPendingPhotos.length === 0 && modalRemovedPhotoIds.length === 0) return;
    await syncEntityPhotos(col, entityId, firebaseUser.uid, modalPendingPhotos, modalRemovedPhotoIds);
  };

  const loadVaultRecords = async () => {
    if (effectiveRole !== 'super_admin') return;
    setLoadingVault(true);
    try {
      const records = await fetchVaultArchiveRecords();
      setVaultRecords(records);
    } finally {
      setLoadingVault(false);
    }
  };

  const openVaultModal = () => {
    setShowVaultModal(true);
    setVaultExpandedId(null);
    void loadVaultRecords();
  };

  const toggleVaultRecordDetails = async (rec: VaultArchiveRecord) => {
    if (vaultExpandedId === rec.id) {
      setVaultExpandedId(null);
      return;
    }
    setVaultExpandedId(rec.id);
    if (rec.entityType === 'photo_batch' && !vaultPhotosByRecord[rec.id]) {
      setLoadingVaultPhotosId(rec.id);
      try {
        const photos = await fetchVaultArchivePhotos(rec.id);
        setVaultPhotosByRecord((prev) => ({ ...prev, [rec.id]: photos }));
      } finally {
        setLoadingVaultPhotosId(null);
      }
    }
  };

  const loadAllData = async () => {
    if (!firebaseUser || !canAccessAdmin) return;
    setLoading(true);
    try {
      const [px, ag, cp, tf, vh, cu, us, dp, lg, pa] = await Promise.all([
        fetchParcels(effectiveRole, firebaseUser.uid, effectivePermissions),
        fetchAgencies(),
        fetchCheckpoints().catch(() => []),
        fetchTariffs(),
        fetchVehicles(),
        fetchCustomers(),
        hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) ? fetchUsers().catch(() => []) : Promise.resolve([]),
        fetchDisputes(true, firebaseUser.uid),
        hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) ? fetchActivityLogs().catch(() => []) : Promise.resolve([]),
        hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) ? fetchPortalAccessList().catch(() => []) : Promise.resolve([]),
        refreshCatalogOptions().catch(() => undefined),
      ]);
      setParcels(px);
      setAgencies(ag);
      setCheckpoints(cp);
      setTariffs(tf);
      setTariffDrafts(Object.fromEntries(tf.map((t) => [t.id, { ...t }])));
      setVehicles(vh);
      setCustomers(cu);
      setUsers(us);
      setDisputes(dp);
      setLogs(lg);
      setPortalAccessList(pa);
    } catch (err) {
      if (isFirestoreOfflineError(err)) {
        console.warn('Admin data load delayed — operating from local cache until Firestore reconnects.');
      } else {
        console.error('Admin data load error:', err);
      }
      pushNotification(
        'Connexion lente : certaines données n’ont pas pu être chargées. Rechargez l’écran.',
        'warning',
        true
      );
    } finally {
      setLoading(false);
    }
  };

  const adminUid = firebaseUser?.uid || '';
  const canManageAgentsLive =
    canAccessAdmin &&
    hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions);
  const canViewParcelsLive =
    canAccessAdmin &&
    (hasPermission(effectiveRole, 'manage_parcels', catalogOptions, effectivePermissions) ||
      hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) ||
      hasPermission(effectiveRole, 'manage_disputes', catalogOptions, effectivePermissions));

  // On mount, fetch only collections that do not have live onSnapshot listeners
  // to avoid duplicating reads and saturating slow/mobile connections.
  useEffect(() => {
    if (!adminUid || !canAccessAdmin) return;
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      fetchCustomers().catch(() => []),
      canManageAgentsLive ? fetchUsers().catch(() => []) : Promise.resolve([]),
      canManageAgentsLive ? fetchPortalAccessList().catch(() => []) : Promise.resolve([]),
    ])
      .then(([cu, us, pa]) => {
        if (cancelled) return;
        setCustomers(cu);
        setUsers(us);
        setPortalAccessList(pa);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [adminUid, canAccessAdmin, canManageAgentsLive]);

  useEffect(() => {
    if (!adminUid || !canAccessAdmin) return;
    const unsubs: Array<() => void> = [
      subscribeAgencies(setAgencies),
      subscribeCheckpoints(setCheckpoints),
      subscribeTariffs((rows) => {
        setTariffs(rows);
        setTariffDrafts((prev) => {
          const next = { ...prev };
          for (const t of rows) {
            if (!next[t.id]) next[t.id] = { ...t };
          }
          return next;
        });
      }),
      subscribeVehicles(setVehicles),
      subscribeDisputes(setDisputes),
    ];
    if (canViewParcelsLive) {
      unsubs.push(
        subscribeStaffParcels((rows) => {
          setParcels(rows);
          setSelectedParcel((prev) => {
            if (!prev) return prev;
            const match = rows.find((p) => p.trackingCode === prev.trackingCode);
            return match || prev;
          });
        })
      );
    }
    if (canManageAgentsLive) {
      unsubs.push(subscribeActivityLogs(setLogs));
    }
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [adminUid, canAccessAdmin, canManageAgentsLive, canViewParcelsLive]);

  const openParcelCode = selectedParcel?.trackingCode || '';
  useEffect(() => {
    if (!adminUid || !canAccessAdmin || !openParcelCode) return;
    return subscribeParcelEvents(openParcelCode, setSelectedEvents);
  }, [adminUid, canAccessAdmin, openParcelCode]);

  useEffect(() => {
    const permBySection: Partial<Record<AdminSection, Parameters<typeof hasPermission>[1]>> = {
      parcels: 'manage_parcels',
      agents: 'manage_agents',
      agencies: 'manage_agencies',
      vehicles: 'manage_vehicles',
      customers: 'manage_customers',
      tariffs: 'manage_tariffs',
    };
    if (section === 'reports') {
      const canSeeReportsSection =
        hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_disputes', catalogOptions, effectivePermissions);
      if (!canSeeReportsSection) {
        setSection('dashboard');
        navigateWithHistory({ params: {}, replace: true });
      }
      return;
    }
    if (section === 'lists') {
      const canManageLists =
        hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_tariffs', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_vehicles', catalogOptions, effectivePermissions);
      if (!canManageLists) {
        setSection('dashboard');
        navigateWithHistory({ params: {}, replace: true });
      }
      return;
    }
    const requiredPerm = permBySection[section];
    if (requiredPerm && !hasPermission(effectiveRole, requiredPerm, catalogOptions, effectivePermissions)) {
      setSection('dashboard');
      navigateWithHistory({ params: {}, replace: true });
    }
  }, [effectiveRole, effectivePermissions, section, catalogOptions]);

  const navigateSection = (nextSection: AdminSection) => {
    setSection(nextSection);
    navigateWithHistory({
      params: {
        section: nextSection === 'dashboard' ? null : nextSection,
      },
    });
  };

  const openParcelDetail = async (parcel: Parcel, opts?: { syncHistory?: boolean }) => {
    setSelectedParcel(parcel);
    setOverrideStatus(parcel.status);
    setOverrideAgencyId(parcel.currentAgencyId || parcel.originAgencyId || agencies[0]?.id || '');
    setOverrideCheckpointMode('__agency__');
    setOverrideCustomCheckpoint('');
    setOverrideJustification('');
    setNotifResult(null);
    setMmResult(null);
    setSelectedParcelPhotos([]);
    if (opts?.syncHistory !== false) {
      navigateWithHistory({
        params: {
          section: section === 'dashboard' ? null : section,
          parcel: parcel.trackingCode,
        },
      });
    }
    const [evts, photos] = await Promise.all([
      fetchParcelEvents(parcel.trackingCode),
      fetchEntityPhotos('parcels', parcel.trackingCode).catch(() => []),
    ]);
    setSelectedEvents(evts);
    setSelectedParcelPhotos(photos);
  };

  const closeParcelDetail = () => {
    setSelectedParcel(null);
    navigateWithHistory({
      params: {
        section: section === 'dashboard' ? null : section,
      },
    });
  };

  useEffect(() => {
    const syncFromUrl = () => {
      const nextSec = readAdminSectionFromUrl();
      setSection(nextSec);
      const parcelCode = (new URLSearchParams(window.location.search).get('parcel') || '').trim().toUpperCase();
      if (!parcelCode) {
        setSelectedParcel(null);
      } else {
        const match = parcels.find((p) => p.trackingCode === parcelCode);
        if (match && selectedParcel?.trackingCode !== match.trackingCode) {
          void openParcelDetail(match, { syncHistory: false });
        }
      }
    };

    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener(URL_SYNC_EVENT, syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener(URL_SYNC_EVENT, syncFromUrl);
    };
  }, [parcels, selectedParcel]);

  // KPIs
  const kpis = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived);
    const todayStr = new Date().toISOString().slice(0, 10);
    const createdToday = active.filter((p) => {
      const ts = p.createdAt as { toDate?: () => Date } | undefined;
      const d = ts?.toDate ? ts.toDate() : null;
      return d ? d.toISOString().slice(0, 10) === todayStr : false;
    }).length;

    const revenuePaid = active
      .filter((p) => p.paymentStatus === 'paye')
      .reduce((acc, p) => acc + (p.priceMGA || 0), 0);

    return {
      total: active.length,
      today: createdToday,
      inTransit: active.filter((p) => p.status === 'en_transit').length,
      atToamasina: active.filter((p) => p.status === 'arrive_toamasina').length,
      toMananara: active.filter((p) => p.status === 'en_route_mananara').length,
      delivered: active.filter((p) => p.status === 'livre').length,
      delayed: active.filter((p) => p.status === 'en_retard').length,
      lostOrAlert: active.filter((p) => p.status === 'signale_perdu').length,
      activeAgents: users.filter((u) => u.status === 'active' && u.role !== 'client' && u.role !== 'recipient').length,
      agenciesCount: agencies.filter((a) => a.isActive).length,
      revenuePaid,
    };
  }, [parcels, users, agencies]);

  // Chart Distributions
  const chartData = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived);
    const byStatus: Record<string, number> = {};
    const byDest: Record<string, number> = {};
    const byOrigin: Record<string, number> = {};
    const byDay: Record<string, number> = {};

    for (const p of active) {
      const sLbl = PARCEL_STATUS_META[p.status]?.shortLabel || p.status;
      byStatus[sLbl] = (byStatus[sLbl] || 0) + 1;
      byDest[p.destinationAgencyName] = (byDest[p.destinationAgencyName] || 0) + 1;
      byOrigin[p.originAgencyName] = (byOrigin[p.originAgencyName] || 0) + 1;
      const ts = p.createdAt as { toDate?: () => Date } | undefined;
      const day = ts?.toDate ? ts.toDate().toISOString().slice(5, 10) : 'Aujourd.';
      byDay[day] = (byDay[day] || 0) + 1;
    }
    return {
      byStatus: Object.entries(byStatus),
      byDest: Object.entries(byDest),
      byOrigin: Object.entries(byOrigin),
      byDay: Object.entries(byDay).slice(-7),
    };
  }, [parcels]);

  const filteredParcels = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return parcels.filter((p) => {
      if (!showArchived && p.isArchived) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (destFilter !== 'all' && p.destinationAgencyId !== destFilter) return false;
      if (!q) return true;
      return (
        p.trackingCode.toLowerCase().includes(q) ||
        p.senderName.toLowerCase().includes(q) ||
        p.senderPhone.toLowerCase().includes(q) ||
        p.recipientName.toLowerCase().includes(q) ||
        p.recipientPhone.toLowerCase().includes(q) ||
        p.destinationAgencyName.toLowerCase().includes(q)
      );
    });
  }, [parcels, searchTerm, statusFilter, destFilter, showArchived]);

  const roleOptions = useMemo(
    () => buildMergedOptionList(ROLE_LABELS, catalogOptions, 'user_role'),
    [catalogOptions]
  );
  const transportModeOptions = useMemo(
    () => buildMergedOptionList(TRANSPORT_MODE_LABELS, catalogOptions, 'transport_mode'),
    [catalogOptions]
  );
  const paymentMethodOptions = useMemo(
    () => buildMergedOptionList(PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method'),
    [catalogOptions]
  );
  const vehicleTypeOptions = useMemo(
    () => buildMergedOptionList(VEHICLE_TYPE_LABELS, catalogOptions, 'vehicle_type'),
    [catalogOptions]
  );

  const cashSummary = useMemo(() => {
    const getParcelIsoDay = (p: Parcel): string => {
      const ts = p.createdAt as { toDate?: () => Date } | undefined;
      if (ts?.toDate) return ts.toDate().toISOString().slice(0, 10);
      if (/^\d{6}-/.test(p.trackingCode)) {
        const yy = p.trackingCode.slice(0, 2);
        const mm = p.trackingCode.slice(2, 4);
        const dd = p.trackingCode.slice(4, 6);
        return `20${yy}-${mm}-${dd}`;
      }
      return '';
    };

    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);
    const yest = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    const cutoff7 = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    const cutoff30 = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);

    const scoped = parcels.filter((p) => {
      if (p.isArchived || p.status === 'annule') return false;
      if (cashAgencyId !== 'all' && p.originAgencyId !== cashAgencyId) return false;
      const day = getParcelIsoDay(p);
      if (!day) return cashPeriod === '30d';
      if (cashPeriod === 'today') return day === todayIso;
      if (cashPeriod === 'yesterday') return day === yest;
      if (cashPeriod === 'custom') return day === cashCustomDate;
      if (cashPeriod === '7d') return day >= cutoff7;
      return day >= cutoff30;
    });

    const todayOnly = parcels.filter(
      (p) => !p.isArchived && p.status !== 'annule' && getParcelIsoDay(p) === todayIso
    );
    const todayPaidMGA = todayOnly
      .filter((p) => p.paymentStatus === 'paye')
      .reduce((acc, p) => acc + (p.priceMGA || 0), 0);
    const todayPendingMGA = todayOnly
      .filter((p) => p.paymentStatus !== 'paye')
      .reduce((acc, p) => acc + (p.priceMGA || 0), 0);

    let totalBilledMGA = 0;
    let totalPaidMGA = 0;
    let totalPartialMGA = 0;
    let totalUnpaidMGA = 0;

    const methodAgg: Record<string, { label: string; count: number; paidMGA: number; pendingMGA: number }> = {};
    for (const opt of paymentMethodOptions) {
      methodAgg[opt.value] = { label: opt.label, count: 0, paidMGA: 0, pendingMGA: 0 };
    }

    const agencyAgg: Record<string, { agencyName: string; count: number; paidMGA: number; pendingMGA: number }> = {};

    for (const p of scoped) {
      const amt = p.priceMGA || 0;
      totalBilledMGA += amt;
      if (p.paymentStatus === 'paye') {
        totalPaidMGA += amt;
      } else if (p.paymentStatus === 'partiel') {
        totalPartialMGA += amt;
        totalUnpaidMGA += amt;
      } else {
        totalUnpaidMGA += amt;
      }

      const methodKey = p.paymentMethod || 'especes';
      if (!methodAgg[methodKey]) {
        methodAgg[methodKey] = {
          label: resolveOptionLabel(methodKey, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method'),
          count: 0,
          paidMGA: 0,
          pendingMGA: 0,
        };
      }
      methodAgg[methodKey].count += 1;
      if (p.paymentStatus === 'paye') {
        methodAgg[methodKey].paidMGA += amt;
      } else {
        methodAgg[methodKey].pendingMGA += amt;
      }

      const agKey = p.originAgencyId || 'autre';
      if (!agencyAgg[agKey]) {
        agencyAgg[agKey] = {
          agencyName: p.originAgencyName || 'Agence',
          count: 0,
          paidMGA: 0,
          pendingMGA: 0,
        };
      }
      agencyAgg[agKey].count += 1;
      if (p.paymentStatus === 'paye') {
        agencyAgg[agKey].paidMGA += amt;
      } else {
        agencyAgg[agKey].pendingMGA += amt;
      }
    }

    const periodLabel =
      cashPeriod === 'today'
        ? `Aujourd'hui (${todayIso})`
        : cashPeriod === 'yesterday'
        ? `Hier (${yest})`
        : cashPeriod === 'custom'
        ? `Date : ${cashCustomDate}`
        : cashPeriod === '7d'
        ? '7 derniers jours'
        : '30 derniers jours';

    const agencyLabel =
      cashAgencyId === 'all'
        ? 'Toutes les agences'
        : agencies.find((a) => a.id === cashAgencyId)?.name || cashAgencyId;

    return {
      periodLabel,
      agencyLabel,
      count: scoped.length,
      totalBilledMGA,
      totalPaidMGA,
      totalPartialMGA,
      totalUnpaidMGA,
      todayCount: todayOnly.length,
      todayPaidMGA,
      todayPendingMGA,
      byMethod: Object.values(methodAgg),
      byAgency: Object.values(agencyAgg).sort((a, b) => b.paidMGA + b.pendingMGA - (a.paidMGA + a.pendingMGA)),
    };
  }, [parcels, agencies, catalogOptions, paymentMethodOptions, cashPeriod, cashCustomDate, cashAgencyId]);

  const activeCreateTariff = useMemo(
    () => tariffs.find((t) => t.originAgencyId === cOrigin && t.destinationAgencyId === cDest) || tariffs[0],
    [tariffs, cOrigin, cDest]
  );

  const computedCreatePrice = useMemo(() => {
    const customMult = catalogOptions.find(
      (o) => o.category === 'transport_mode' && o.code === cMode
    )?.multiplier;
    return calculateTariffPrice(activeCreateTariff, cWeight, cDims, cMode, cFragile, cDeclared, customMult);
  }, [activeCreateTariff, cWeight, cDims, cMode, cFragile, cDeclared, catalogOptions]);

  const createRoutePreview = useMemo(() => {
    const originAg = agencies.find((a) => a.id === cOrigin);
    const destAg = agencies.find((a) => a.id === cDest);
    return buildRoutePreviewStops(originAg, destAg, agencies, checkpoints);
  }, [agencies, checkpoints, cOrigin, cDest]);

  const openCreateParcelModal = () => {
    setEditingParcel(null);
    setCOrigin(agencies[0]?.id || '');
    setCDest(agencies[agencies.length - 1]?.id || agencies[0]?.id || '');
    setCSender('');
    setCSenderPhone('');
    setCRecipient('');
    setCRecipientPhone('');
    setCAddress('');
    setCPickup('');
    setCContent('');
    setCCount(1);
    setCWeight(5);
    setCDims('40x30x25');
    setCDeclared(0);
    setCFragile(false);
    setCMode('standard');
    setCPayMethod('especes');
    setCPayStatus('paye');
    setCVehicleId('');
    setCComments('');
    setCPhoto('');
    resetModalPhotos();
    setShowCreateModal(true);
  };

  const openEditParcelModal = (parcel: Parcel) => {
    setEditingParcel(parcel);
    setCOrigin(parcel.originAgencyId);
    setCDest(parcel.destinationAgencyId);
    setCSender(parcel.senderName);
    setCSenderPhone(parcel.senderPhone);
    setCRecipient(parcel.recipientName);
    setCRecipientPhone(parcel.recipientPhone);
    setCAddress(parcel.deliveryAddress || '');
    setCPickup(parcel.pickupPoint || '');
    setCContent(parcel.contentDescription);
    setCCount(parcel.parcelCount || 1);
    setCWeight(parcel.weightKg || 1);
    setCDims(parcel.dimensions || '40x30x25');
    setCDeclared(parcel.declaredValueMGA || 0);
    setCFragile(Boolean(parcel.fragile));
    setCMode(parcel.transportMode || 'standard');
    setCPayMethod(parcel.paymentMethod || 'especes');
    setCPayStatus(parcel.paymentStatus || 'non_paye');
    setCVehicleId(parcel.assignedVehicleId || '');
    setCComments(parcel.internalComments || '');
    setCPhoto(parcel.parcelPhotoDataUrl || '');
    loadModalPhotos('parcels', parcel.trackingCode);
    setShowCreateModal(true);
  };

  const handleAdminSaveParcel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const origin = agencies.find((a) => a.id === cOrigin) || agencies[0];
    const dest = agencies.find((a) => a.id === cDest) || agencies[agencies.length - 1];
    const veh = vehicles.find((v) => v.id === cVehicleId);
    if (!origin || !dest) {
      notify('Veuillez d’abord ajouter au moins une agence avant de créer un colis.', 'warning');
      return;
    }

    setSavingWithPhotos(true);
    try {
      const payload = {
        originAgency: origin,
        destinationAgency: dest,
        senderName: cSender,
        senderPhone: cSenderPhone,
        recipientName: cRecipient,
        recipientPhone: cRecipientPhone,
        deliveryAddress: cAddress || `Retrait agence ${dest.city}`,
        pickupPoint: cPickup || dest.name,
        contentDescription: cContent,
        parcelCount: cCount,
        weightKg: cWeight,
        dimensions: cDims,
        declaredValueMGA: cDeclared,
        fragile: cFragile,
        transportMode: cMode,
        priceMGA: computedCreatePrice,
        paymentMethod: cPayMethod,
        paymentStatus: cPayStatus,
        assignedVehicleId: veh?.id,
        assignedVehiclePlate: veh?.plateNumber,
        parcelPhotoDataUrl: cPhoto || modalPendingPhotos[0]?.dataUrl || '',
        internalComments: cComments,
        photoCount: editingParcel
          ? undefined
          : modalPendingPhotos.length,
      };

      const actor = {
        uid: firebaseUser.uid,
        displayName: profile?.displayName || firebaseUser.displayName || 'Admin',
        role: effectiveRole,
        permissions: effectivePermissions,
      };

      if (editingParcel) {
        await updateParcelDetailsAdmin(editingParcel, payload, actor);
        await syncModalPhotosIfNeeded('parcels', editingParcel.trackingCode);
        setShowCreateModal(false);
        setEditingParcel(null);
        resetModalPhotos();
        await loadAllData();
        if (selectedParcel?.trackingCode === editingParcel.trackingCode) {
          const refreshed = (await fetchParcels(effectiveRole, firebaseUser.uid, effectivePermissions)).find(
            (p) => p.trackingCode === editingParcel.trackingCode
          );
          if (refreshed) await openParcelDetail(refreshed);
        }
        notify(`Colis ${editingParcel.trackingCode} mis à jour.`);
      } else {
        const created = await createParcel(payload, actor);
        await syncModalPhotosIfNeeded('parcels', created.trackingCode);
        setShowCreateModal(false);
        setCSender('');
        setCSenderPhone('');
        setCRecipient('');
        setCRecipientPhone('');
        setCContent('');
        setCPhoto('');
        resetModalPhotos();
        setLabelParcel(created);
        await loadAllData();
        notify(`Colis ${created.trackingCode} créé.`);
      }
    } finally {
      setSavingWithPhotos(false);
    }
  };

  const handleManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !selectedParcel || !overrideJustification.trim()) return;
    const selectedCp =
      overrideCheckpointMode !== '__agency__' && overrideCheckpointMode !== '__custom__'
        ? checkpoints.find((c) => c.id === overrideCheckpointMode)
        : undefined;
    const ag =
      agencies.find((a) => a.id === (selectedCp?.agencyId || overrideAgencyId)) ||
      agencies[0];

    let checkpointLabel = ag?.name || selectedParcel.currentAgencyName || 'Point de contrôle';
    let checkpointCity = ag?.city || 'Madagascar';
    if (overrideCheckpointMode === '__custom__' && overrideCustomCheckpoint.trim()) {
      checkpointLabel = overrideCustomCheckpoint.trim();
      checkpointCity = overrideCustomCheckpoint.trim();
    } else if (selectedCp) {
      checkpointLabel = selectedCp.name;
      checkpointCity = selectedCp.city;
    }

    await updateParcelCheckpoint(
      selectedParcel,
      overrideStatus,
      { id: ag?.id || selectedCp?.id || 'controle', name: checkpointLabel, city: checkpointCity },
      {
        uid: firebaseUser.uid,
        displayName: profile?.displayName || firebaseUser.displayName || 'Admin',
        role: effectiveRole,
      },
      {
        scanMethod: 'admin_override',
        justification: overrideJustification.trim(),
        note: `Point de contrôle : ${checkpointLabel} — ${overrideJustification.trim()}`,
      }
    );
    notify(`Point de contrôle « ${checkpointLabel} » enregistré.`);
    await loadAllData();
    const updated = (await fetchParcels(effectiveRole, firebaseUser.uid, effectivePermissions)).find(
      (p) => p.trackingCode === selectedParcel.trackingCode
    );
    if (updated) await openParcelDetail(updated);
  };

  const handleSendTrackingNotification = async (channel: 'sms' | 'whatsapp') => {
    if (!selectedParcel) return;
    const message = buildParcelAlertMessage({
      parcel: selectedParcel,
      status: selectedParcel.status,
      checkpointCity: selectedParcel.currentAgencyName || selectedParcel.originAgencyName,
      includePickupCode: true,
    });
    const localWaLink = buildWhatsAppUrl(selectedParcel.recipientPhone, message) || undefined;
    const localSmsLink = buildSmsUrl(selectedParcel.recipientPhone, message) || undefined;

    try {
      const res = await fetch('/api/v1/notifications/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackingCode: selectedParcel.trackingCode,
          channel,
          recipientPhone: selectedParcel.recipientPhone,
          statusLabel: PARCEL_STATUS_META[selectedParcel.status].label,
          pickupCode: selectedParcel.pickupCode,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setNotifResult({
          preview: selectedParcel.pickupCode
            ? `${data.messagePreview || message} (Code retrait : ${selectedParcel.pickupCode})`
            : data.messagePreview || message,
          waLink: localWaLink || data.whatsappDeepLink,
          smsLink: localSmsLink,
        });
        return;
      }
    } catch {
      // Fallback cleanly to local client link formatting
    }

    setNotifResult({
      preview: message,
      waLink: localWaLink,
      smsLink: localSmsLink,
    });
  };

  const handleInitMobileMoney = async (operator: 'mvola' | 'orange_money' | 'airtel_money') => {
    if (!selectedParcel) return;
    const res = await fetch('/api/v1/payments/mobile-money/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackingCode: selectedParcel.trackingCode,
        operator,
        amountMGA: selectedParcel.priceMGA,
        payerPhone: selectedParcel.senderPhone,
      }),
    });
    const data = await res.json();
    setMmResult(`Réf ${data.reference} · USSD ${data.ussdHint} · ${formatMGA(data.amountMGA)}`);
  };

  const exportCsvOrExcel = (format: 'csv' | 'xls') => {
    const rows = parcels.filter((p) => {
      if (repAgency !== 'all' && p.originAgencyId !== repAgency) return false;
      if (repDest !== 'all' && p.destinationAgencyId !== repDest) return false;
      return true;
    });
    const headers = [
      'Code Suivi',
      'Origine',
      'Destination',
      'Expéditeur',
      'Destinataire',
      'Poids kg',
      'Prix MGA',
      'Paiement',
      'Statut',
      'Date Création',
    ];
    const sep = format === 'csv' ? ',' : '\t';
    const lines = [
      headers.join(sep),
      ...rows.map((r) =>
        [
          r.trackingCode,
          r.originAgencyName,
          r.destinationAgencyName,
          r.senderName,
          r.recipientName,
          r.weightKg,
          r.priceMGA,
          PAYMENT_STATUS_LABELS[r.paymentStatus],
          PARCEL_STATUS_META[r.status].shortLabel,
          formatDateTime(r.createdAt),
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(sep)
      ),
    ];
    const blob = new Blob([lines.join('\n')], {
      type: format === 'csv' ? 'text/csv;charset=utf-8;' : 'application/vnd.ms-excel;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport-tanacolis-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-5">
          <div className="flex justify-center">
            <BarChart3 className="w-10 h-10 text-emerald-700" />
          </div>
          <AuthChoicePanel
            title="TanaColis — Console Administration"
            subtitle="Connectez-vous avec les identifiants créés par l’administration (e-mail / nom et mot de passe) ou avec votre compte Gmail."
          />
        </div>
      </div>
    );
  }

  if (!canAccessAdmin) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-amber-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Accès administrateur requis</h1>
          <p className="text-sm text-slate-600">
            Votre rôle actuel ({resolveOptionLabel(effectiveRole, ROLE_LABELS, catalogOptions, 'user_role')}) ne dispose pas des permissions d&apos;administration.
          </p>
        </div>
      </div>
    );
  }

  const openAddAgencyModal = () => {
    setEditingAgency(null);
    setAgencyCode('');
    setAgencyName('');
    setAgencyCity('');
    setAgencyOrder(Math.min(20, agencies.length + 1));
    setAgencyAddress('');
    setAgencyPhone('');
    setAgencyHours('07h00 – 17h30');
    setAgencyDays('Lun – Sam');
    setAgencyManagerName('');
    setAgencyActive(true);
    setAgencyBlocked(false);
    setAgencyBlockReason('');
    resetModalPhotos();
    setShowAgencyModal(true);
  };

  const openEditAgencyModal = (ag: Agency) => {
    setEditingAgency(ag);
    setAgencyCode(ag.code);
    setAgencyName(ag.name);
    setAgencyCity(ag.city);
    setAgencyOrder(ag.corridorOrder || 1);
    setAgencyAddress(ag.address || '');
    setAgencyPhone(ag.phone || '');
    setAgencyHours(ag.openingHours || '07h00 – 17h30');
    setAgencyDays(ag.openDays || 'Lun – Sam');
    setAgencyManagerName(ag.managerName || '');
    setAgencyActive(Boolean(ag.isActive));
    setAgencyBlocked(Boolean(ag.isBlocked));
    setAgencyBlockReason(ag.blockReason || '');
    loadModalPhotos('agencies', ag.id);
    setShowAgencyModal(true);
  };

  const openAddCustomerModal = () => {
    setEditingCustomer(null);
    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustAddress('');
    setCustNotes('');
    setCustBlocked(false);
    setCustBlockReason('');
    resetModalPhotos();
    setShowCustomerModal(true);
  };

  const openEditCustomerModal = (c: Customer) => {
    setEditingCustomer(c);
    setCustName(c.fullName);
    setCustPhone(c.phone);
    setCustEmail(c.email || '');
    setCustAddress(c.address || '');
    setCustNotes(c.notes || '');
    setCustBlocked(Boolean(c.isBlocked));
    setCustBlockReason(c.blockReason || '');
    loadModalPhotos('customers', c.id);
    setShowCustomerModal(true);
  };

  const openAddAgentModal = () => {
    setEditingAgent(null);
    setAgDisplayName('');
    setAgEmail('');
    setAgPhone('');
    setAgRole('agent');
    setAgAgencyId(agencies[0]?.id || '');
    setAgStatus('active');
    setAgPinCode('');
    setAgBadgeNumber('');
    setAgJobTitle('');
    setAgAddress('');
    setAgNotes('');
    setAgPassword('');
    setAgShowPassword(false);
    setAgPermissions(getRoleDefaultPermissions('agent', catalogOptions));
    resetModalPhotos();
    setShowAgentModal(true);
  };

  const openEditAgentModal = (u: UserProfile) => {
    setEditingAgent(u);
    setAgDisplayName(u.displayName);
    setAgEmail(u.email);
    setAgPhone(u.phone || '');
    setAgRole(u.role);
    setAgAgencyId(u.agencyId || '');
    setAgStatus(u.status);
    setAgPinCode(u.pinCode || '');
    setAgBadgeNumber(u.badgeNumber || '');
    setAgJobTitle(u.jobTitle || '');
    setAgAddress(u.address || '');
    setAgNotes(u.notes || '');
    setAgPassword('');
    setAgShowPassword(false);
    setAgPermissions(
      Array.isArray(u.permissions)
        ? [...u.permissions]
        : getRoleDefaultPermissions(u.role, catalogOptions)
    );
    loadModalPhotos('users', u.uid);
    setShowAgentModal(true);
  };

  const openAddVehicleModal = () => {
    setEditingVehicle(null);
    setNewVehiclePlate('');
    setNewVehicleModel('');
    setNewVehicleType('fourgon');
    setNewVehicleCap(2500);
    setNewVehicleDriver('');
    setNewVehiclePhone('');
    setNewVehicleGps('');
    resetModalPhotos();
    setShowVehicleModal(true);
  };

  const openEditVehicleModal = (v: Vehicle) => {
    setEditingVehicle(v);
    setNewVehiclePlate(v.plateNumber);
    setNewVehicleModel(v.model || '');
    setNewVehicleType(v.type);
    setNewVehicleCap(v.capacityKg);
    setNewVehicleDriver(v.driverName || '');
    setNewVehiclePhone(v.driverPhone || '');
    setNewVehicleGps(v.gpsDeviceId || '');
    loadModalPhotos('vehicles', v.id);
    setShowVehicleModal(true);
  };

  const openAddCheckpointModal = () => {
    setEditingCheckpoint(null);
    setCpName('');
    setCpCity('');
    setCpSubtitle('');
    setCpOrder(Math.min(50, checkpoints.length + 1));
    setCpAgencyId(agencies[0]?.id || '');
    setCpActive(true);
    setShowCheckpointModal(true);
  };

  const openEditCheckpointModal = (cp: Checkpoint) => {
    setEditingCheckpoint(cp);
    setCpName(cp.name);
    setCpCity(cp.city);
    setCpSubtitle(cp.subtitle || '');
    setCpOrder(cp.order || 1);
    setCpAgencyId(cp.agencyId || '');
    setCpActive(cp.isActive !== false);
    setShowCheckpointModal(true);
  };

  const openAddTariffModal = () => {
    setEditingTariff(null);
    const defaultOrigin = agencies[0]?.id || '';
    const defaultDest = agencies[agencies.length - 1]?.id || agencies[0]?.id || '';
    setTfOrigin(defaultOrigin);
    setTfDest(defaultDest);
    setTfLabel('');
    setTfBase(10000);
    setTfPerKg(3000);
    setTfPerVol(45000);
    setTfExpressMult(1.45);
    setTfFragile(3500);
    setTfInsurance(1.5);
    setTfPromo(0);
    setTfHours(24);
    setTfActive(true);
    setShowTariffModal(true);
  };

  const openEditTariffModal = (t: Tariff) => {
    setEditingTariff(t);
    setTfOrigin(t.originAgencyId);
    setTfDest(t.destinationAgencyId);
    setTfLabel(t.label);
    setTfBase(t.basePriceMGA);
    setTfPerKg(t.pricePerKgMGA);
    setTfPerVol(t.pricePerVolumeM3MGA ?? 40000);
    setTfExpressMult(t.expressMultiplier ?? 1.45);
    setTfFragile(t.fragileSurchargeMGA ?? 3000);
    setTfInsurance(t.insuranceRatePercent ?? 1.5);
    setTfPromo(t.promoDiscountPercent ?? 0);
    setTfHours(t.estimatedHours ?? 24);
    setTfActive(t.isActive !== false);
    setShowTariffModal(true);
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode; visible: boolean }> = [
    { id: 'dashboard', label: 'Tableau de bord', icon: <BarChart3 className="w-4 h-4" />, visible: true },
    { id: 'parcels', label: 'Gestion des colis', icon: <Package className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_parcels', catalogOptions, effectivePermissions) },
    {
      id: 'extensions',
      label: 'Départs & Pro RN5',
      icon: <Calendar className="w-4 h-4" />,
      visible:
        hasPermission(effectiveRole, 'manage_parcels', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_vehicles', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions),
    },
    { id: 'agents', label: 'Agents & Rôles', icon: <UserCheck className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) },
    { id: 'agencies', label: 'Agences', icon: <Building2 className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_agencies', catalogOptions, effectivePermissions) },
    { id: 'vehicles', label: 'Véhicules', icon: <Truck className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_vehicles', catalogOptions, effectivePermissions) },
    { id: 'customers', label: 'Clients', icon: <Users className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_customers', catalogOptions, effectivePermissions) },
    { id: 'tariffs', label: 'Tarifs & Paiements', icon: <CreditCard className="w-4 h-4" />, visible: hasPermission(effectiveRole, 'manage_tariffs', catalogOptions, effectivePermissions) },
    {
      id: 'lists',
      label: 'Listes & Personnalisation',
      icon: <SlidersHorizontal className="w-4 h-4" />,
      visible:
        hasPermission(effectiveRole, 'manage_agents', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_tariffs', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_vehicles', catalogOptions, effectivePermissions),
    },
    {
      id: 'reports',
      label: 'Rapports & Litiges',
      icon: <FileSpreadsheet className="w-4 h-4" />,
      visible:
        hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) ||
        hasPermission(effectiveRole, 'manage_disputes', catalogOptions, effectivePermissions),
    },
  ];

  const visibleNavItems = navItems.filter((n) => n.visible);

  const handleSaveNewCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatalogLabel.trim()) return;
    setSavingCatalog(true);
    try {
      const saved = await saveCatalogOption({
        category: newCatalogCategory,
        label: newCatalogLabel.trim(),
        ...(newCatalogCategory === 'transport_mode' ? { multiplier: newCatalogMultiplier } : {}),
        ...(newCatalogCategory === 'user_role'
          ? { baseTemplate: newCatalogBaseRole, permissions: newCatalogPerms }
          : {}),
      });
      await refreshCatalogOptions();
      setNewCatalogLabel('');
      notify(`Nouvel élément ajouté : ${saved.label}`);
    } finally {
      setSavingCatalog(false);
    }
  };

  const handleDeleteOrDisableCatalogItem = async (item: ManageableCatalogItem) => {
    if (item.category === 'user_role' && item.code === 'super_admin') {
      notify('Le rôle Super Administrateur ne peut pas être supprimé.', 'warning');
      return;
    }
    if (item.isBuiltin) {
      await saveCatalogOption({
        category: item.category,
        code: item.code,
        label: item.label,
        ...(typeof item.multiplier === 'number' ? { multiplier: item.multiplier } : {}),
        ...(item.baseTemplate ? { baseTemplate: item.baseTemplate } : {}),
        ...(item.permissions ? { permissions: item.permissions } : {}),
        isActive: false,
      });
      await refreshCatalogOptions();
      notify(`« ${item.label} » retiré des listes du site (réactivable à tout moment).`);
    } else {
      await deleteCatalogOption(item.id, {
        category: item.category,
        code: item.code,
        label: item.label,
      });
      await refreshCatalogOptions();
      notify(`Option « ${item.label} » supprimée des listes du site.`);
    }
  };

  const handleRestoreBuiltinCatalogItem = async (item: ManageableCatalogItem) => {
    if (item.hasCustomDoc && !item.isBuiltin) return;
    await saveCatalogOption({
      category: item.category,
      code: item.code,
      label: item.label,
      ...(typeof item.multiplier === 'number' ? { multiplier: item.multiplier } : {}),
      ...(item.baseTemplate ? { baseTemplate: item.baseTemplate } : {}),
      ...(item.permissions ? { permissions: item.permissions } : {}),
      isActive: true,
    });
    await refreshCatalogOptions();
    notify(`« ${item.label} » réactivé dans les listes.`);
  };

  const handleStartEditCatalogItem = (item: ManageableCatalogItem) => {
    setEditingCatalogItem(item);
    setEditCatalogLabel(item.label);
    setEditCatalogMultiplier(item.multiplier ?? 1);
    setEditCatalogBaseRole(item.baseTemplate || (ROLE_PERMISSIONS[item.code] ? item.code : 'agent'));
    setEditCatalogPerms(
      item.permissions || ROLE_PERMISSIONS[item.baseTemplate || item.code] || ROLE_PERMISSIONS.agent
    );
  };

  const handleSaveEditCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCatalogItem || !editCatalogLabel.trim()) return;
    setSavingCatalog(true);
    try {
      await saveCatalogOption({
        category: editingCatalogItem.category,
        code: editingCatalogItem.code,
        label: editCatalogLabel.trim(),
        ...(editingCatalogItem.category === 'transport_mode'
          ? { multiplier: editCatalogMultiplier }
          : {}),
        ...(editingCatalogItem.category === 'user_role'
          ? { baseTemplate: editCatalogBaseRole, permissions: editCatalogPerms }
          : {}),
        isActive: editingCatalogItem.isActive,
      });
      await refreshCatalogOptions();
      notify(`Élément « ${editCatalogLabel.trim()} » modifié.`);
      setEditingCatalogItem(null);
    } finally {
      setSavingCatalog(false);
    }
  };

  const renderCustomCatalogCard = (title = 'Contrôle complet des listes & rôles') => {
    const builtinMapByCategory: Record<CatalogOptionCategory, Record<string, string>> = {
      transport_mode: TRANSPORT_MODE_LABELS,
      payment_method: PAYMENT_METHOD_LABELS,
      user_role: ROLE_LABELS,
      vehicle_type: VEHICLE_TYPE_LABELS,
    };
    const catLabels: Record<CatalogOptionCategory, string> = {
      transport_mode: 'Mode de transport',
      payment_method: 'Mode de paiement',
      user_role: 'Rôle agent / membre',
      vehicle_type: 'Type de véhicule',
    };
    const itemsInCategory = buildManageableOptionList(
      builtinMapByCategory[newCatalogCategory],
      catalogOptions,
      newCatalogCategory
    );

    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ajoutez, modifiez ou supprimez n&apos;importe quel élément (y compris ceux par défaut) des listes de transport, paiement, rôle et véhicule.
          </p>
        </div>

        <form onSubmit={handleSaveNewCatalogItem} className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Liste à gérer / personnaliser</label>
            <AdaptiveChoiceField
              ariaLabel="Catégorie d'option personnalisée"
              value={newCatalogCategory}
              onChange={(val) => {
                setNewCatalogCategory(val as CatalogOptionCategory);
                setEditingCatalogItem(null);
              }}
              options={[
                { value: 'transport_mode', label: 'Modes de transport' },
                { value: 'payment_method', label: 'Modes de paiement' },
                { value: 'user_role', label: 'Rôles membres' },
                { value: 'vehicle_type', label: 'Types de véhicule' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ajouter un nouvel élément ({catLabels[newCatalogCategory]})</label>
              <input
                required
                minLength={2}
                value={newCatalogLabel}
                onChange={(e) => setNewCatalogLabel(e.target.value)}
                placeholder={
                  newCatalogCategory === 'transport_mode'
                    ? 'Ex. Maritime / Pirogue rapide'
                    : newCatalogCategory === 'payment_method'
                    ? 'Ex. Virement BNI / Chèque'
                    : newCatalogCategory === 'user_role'
                    ? 'Ex. Superviseur Portuaire'
                    : 'Ex. Camion frigorifique'
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl min-h-[38px]"
              />
            </div>

            {newCatalogCategory === 'transport_mode' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Coefficient tarifaire</label>
                <input
                  type="number"
                  step={0.05}
                  min={0.2}
                  max={10}
                  value={newCatalogMultiplier}
                  onChange={(e) => setNewCatalogMultiplier(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl min-h-[38px]"
                />
              </div>
            )}

            {newCatalogCategory === 'user_role' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Modèle de base</label>
                <AdaptiveChoiceField
                  ariaLabel="Modèle de base du rôle"
                  value={newCatalogBaseRole}
                  onChange={(val) => {
                    setNewCatalogBaseRole(val);
                    setNewCatalogPerms(ROLE_PERMISSIONS[val] || ROLE_PERMISSIONS.agent);
                  }}
                  options={[
                    { value: 'agent', label: 'Agent terrain' },
                    { value: 'driver', label: 'Chauffeur' },
                    { value: 'courier', label: 'Livreur' },
                    { value: 'agency_manager', label: "Responsable d'agence" },
                    { value: 'admin', label: 'Administrateur' },
                  ]}
                />
              </div>
            )}
          </div>

          {newCatalogCategory === 'user_role' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Permissions du rôle (choix multiple)
              </label>
              <AdaptiveChoiceField
                multiple
                compact
                ariaLabel="Permissions du nouveau rôle"
                values={newCatalogPerms}
                onChange={(vals) => setNewCatalogPerms(vals as Permission[])}
                options={Object.entries(PERMISSION_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingCatalog || !newCatalogLabel.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" />
              {savingCatalog ? 'Ajout...' : 'Ajouter cet élément'}
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            Éléments de la liste « {catLabels[newCatalogCategory]} » ({itemsInCategory.filter((i) => i.isActive).length} actif(s) / {itemsInCategory.length} total)
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {itemsInCategory.map((item) => {
              const isEditing = editingCatalogItem?.id === item.id;
              const isProtectedSuper = item.category === 'user_role' && item.code === 'super_admin';
              return (
                <div
                  key={item.id}
                  className={`px-4 py-3 space-y-2.5 ${item.isActive ? 'bg-white' : 'bg-slate-50 opacity-80'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                            !item.isActive
                              ? 'bg-rose-50 text-rose-700'
                              : item.isBuiltin
                              ? item.hasCustomDoc
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                              : 'bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          {!item.isActive
                            ? 'Supprimé du site'
                            : item.isBuiltin
                            ? item.hasCustomDoc
                              ? 'Modifié'
                              : 'Par défaut'
                            : 'Personnalisé'}
                        </span>
                        <span className={`text-xs font-bold ${item.isActive ? 'text-slate-900' : 'line-through text-slate-500'}`}>
                          {item.label}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">{item.code}</span>
                        {item.category === 'transport_mode' && typeof item.multiplier === 'number' && (
                          <span className="text-[11px] font-mono text-slate-600">×{item.multiplier}</span>
                        )}
                      </div>
                      {item.category === 'user_role' && item.permissions && item.permissions.length > 0 && (
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-2xl">
                          {item.permissions.length} permission(s) : {item.permissions.map((p) => PERMISSION_LABELS[p] || p).join(', ')}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingCatalogItem(null) : handleStartEditCatalogItem(item))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg min-h-[30px]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {isEditing ? 'Fermer' : 'Modifier'}
                      </button>

                      {item.isActive ? (
                        <button
                          type="button"
                          disabled={isProtectedSuper}
                          title={isProtectedSuper ? 'Rôle Super Administrateur protégé' : 'Supprimer de la liste'}
                          onClick={() => void handleDeleteOrDisableCatalogItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 rounded-lg min-h-[30px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleRestoreBuiltinCatalogItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg min-h-[30px]"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Réactiver
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditing && (
                    <form
                      onSubmit={handleSaveEditCatalogItem}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Nom affiché</label>
                          <input
                            required
                            minLength={2}
                            value={editCatalogLabel}
                            onChange={(e) => setEditCatalogLabel(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                        {item.category === 'transport_mode' && (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">Coefficient tarifaire</label>
                            <input
                              type="number"
                              step={0.05}
                              min={0.2}
                              max={10}
                              value={editCatalogMultiplier}
                              onChange={(e) => setEditCatalogMultiplier(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg min-h-[36px]"
                            />
                          </div>
                        )}
                        {item.category === 'user_role' && (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">Modèle de base</label>
                            <AdaptiveChoiceField
                              ariaLabel="Modifier modèle de base"
                              value={editCatalogBaseRole}
                              onChange={(val) => setEditCatalogBaseRole(val)}
                              options={[
                                { value: 'agent', label: 'Agent terrain' },
                                { value: 'driver', label: 'Chauffeur' },
                                { value: 'courier', label: 'Livreur' },
                                { value: 'agency_manager', label: "Responsable d'agence" },
                                { value: 'admin', label: 'Administrateur' },
                              ]}
                            />
                          </div>
                        )}
                      </div>

                      {item.category === 'user_role' && !isProtectedSuper && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Permissions (cases à cocher)
                          </label>
                          <AdaptiveChoiceField
                            multiple
                            compact
                            ariaLabel="Modifier les permissions"
                            values={editCatalogPerms}
                            onChange={(vals) => setEditCatalogPerms(vals as Permission[])}
                            options={Object.entries(PERMISSION_LABELS).map(([value, label]) => ({ value, label }))}
                          />
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingCatalogItem(null)}
                          className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-200 rounded-lg"
                        >
                          Annuler
                        </button>
                        <button
                          type="submit"
                          disabled={savingCatalog}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Enregistrer
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
      {/* Sidebar Navigation */}
      <aside className="lg:w-64 shrink-0 space-y-4 no-print">
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1">
          <div className="px-3 py-2 text-xs font-medium text-slate-500">
            {resolveOptionLabel(effectiveRole, ROLE_LABELS, catalogOptions, 'user_role')}
          </div>
          {visibleNavItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateSection(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors min-h-[44px] ${
                section === item.id
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>

        {hasPermission(effectiveRole, 'register_parcel', catalogOptions, effectivePermissions) && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800">Actions rapides</div>
            <button
              type="button"
              onClick={openCreateParcelModal}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              Créer un colis
            </button>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 space-y-6">
        {/* 4.1 TABLEAU DE BORD */}
        {section === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Tableau de bord logistique</h1>
                <p className="text-sm text-slate-600">Axe Antananarivo → Toamasina → Mananara Nord</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {effectiveRole === 'super_admin' && (
                  <>
                    <button
                      type="button"
                      onClick={openVaultModal}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl min-h-[40px]"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Coffre-fort protégé
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPurgeConfirm(true)}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl min-h-[40px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Vider les données
                    </button>
                  </>
                )}
                {(effectiveRole === 'super_admin' || effectiveRole === 'admin') && (
                  <button
                    type="button"
                    disabled={seedingTestData}
                    onClick={async () => {
                      if (!firebaseUser) return;
                      setSeedingTestData(true);
                      try {
                        const res = await seedTestSampleData({
                          uid: firebaseUser.uid,
                          displayName: profile?.displayName || firebaseUser.displayName || 'Admin',
                          role: effectiveRole,
                        });
                        await loadAllData();
                        notify(
                          `${res.parcelsCreated} colis de test ajoutés (${res.trackingCodes.join(', ')}) avec agences, tarifs, véhicules, clients et agents.`,
                          'success'
                        );
                      } catch (err) {
                        notify(
                          err instanceof Error ? err.message : "Erreur lors de l'ajout des données de test.",
                          'error'
                        );
                      } finally {
                        setSeedingTestData(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-xl min-h-[40px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {seedingTestData ? 'Ajout en cours...' : 'Ajouter 5 données de test'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadAllData()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-xl hover:bg-slate-50 min-h-[40px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Actualiser
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
              {[
                { label: 'Total colis', value: kpis.total, tone: 'text-slate-900' },
                { label: "Aujourd'hui", value: kpis.today, tone: 'text-slate-900' },
                { label: 'En transit', value: kpis.inTransit, tone: 'text-amber-700' },
                { label: 'Arrivés Toamasina', value: kpis.atToamasina, tone: 'text-amber-700' },
                { label: 'Route Mananara', value: kpis.toMananara, tone: 'text-emerald-700' },
                { label: 'Livrés', value: kpis.delivered, tone: 'text-emerald-700' },
                { label: 'En retard', value: kpis.delayed, tone: 'text-amber-700' },
                { label: 'Perdus / Signalés', value: kpis.lostOrAlert, tone: 'text-rose-700' },
                { label: 'Agents actifs', value: kpis.activeAgents, tone: 'text-slate-900' },
                { label: 'Agences actives', value: kpis.agenciesCount, tone: 'text-slate-900' },
                { label: 'Revenus encaissés', value: formatMGA(kpis.revenuePaid), tone: 'text-emerald-700', span: true },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`bg-white border border-slate-200 rounded-xl p-4 ${item.span ? 'col-span-2' : ''}`}
                >
                  <div className="text-xs text-slate-500">{item.label}</div>
                  <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${item.tone}`}>
                    {item.value}
                  </div>
                </div>
              ))}
            </div>

            {/* Today's Cash Summary Banner */}
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-emerald-950">
                    Caisse du jour ({cashSummary.todayCount} colis enregistrés aujourd&apos;hui)
                  </div>
                  <div className="text-xs text-emerald-900 mt-0.5 tabular-nums">
                    Encaissé : <span className="font-bold">{formatMGA(cashSummary.todayPaidMGA)}</span> · Reste à percevoir :{' '}
                    <span className="font-bold text-amber-800">{formatMGA(cashSummary.todayPendingMGA)}</span>
                  </div>
                </div>
              </div>
              {hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) && (
                <button
                  type="button"
                  onClick={() => navigateSection('reports')}
                  className="px-4 py-2 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-950 text-xs font-semibold rounded-xl min-h-[40px] shrink-0"
                >
                  Ouvrir le suivi de caisse détaillé
                </button>
              )}
            </div>

            {/* 4 Charts Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                { title: 'Colis par statut', items: chartData.byStatus, color: 'bg-emerald-700' },
                { title: 'Colis par destination', items: chartData.byDest, color: 'bg-slate-800' },
                { title: 'Colis par agence de départ', items: chartData.byOrigin, color: 'bg-amber-600' },
                { title: 'Volume par jour', items: chartData.byDay, color: 'bg-emerald-600' },
              ].map((chart) => {
                const maxVal = Math.max(1, ...chart.items.map(([, v]) => v));
                return (
                  <div key={chart.title} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <h2 className="text-sm font-bold text-slate-900">{chart.title}</h2>
                    {chart.items.length === 0 ? (
                      <p className="text-xs text-slate-500">Aucune donnée disponible.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {chart.items.map(([label, val]) => (
                          <div key={label} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-700 truncate pr-2">{label}</span>
                              <span className="font-mono font-semibold text-slate-900 tabular-nums">{val}</span>
                            </div>
                            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${chart.color} rounded-full`}
                                style={{ width: `${Math.round((val / maxVal) * 100)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 4.2 & 4.3 GESTION DES COLIS */}
        {section === 'parcels' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex-1 flex flex-wrap gap-2">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Rechercher par code, nom, téléphone, destination..."
                  className="flex-1 min-w-[220px] px-3.5 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px]"
                />
                <AdaptiveChoiceField
                  ariaLabel="Filtrer par statut"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  selectClassName="px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                  options={[
                    { value: 'all', label: 'Tous statuts' },
                    ...Object.entries(PARCEL_STATUS_META).map(([k, m]) => ({ value: k, label: m.shortLabel })),
                  ]}
                />
                <AdaptiveChoiceField
                  compact
                  ariaLabel="Filtrer par destination"
                  value={destFilter}
                  onChange={setDestFilter}
                  selectClassName="px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                  options={[
                    { value: 'all', label: 'Toutes destinations' },
                    ...agencies.map((a) => ({ value: a.id, label: a.city })),
                  ]}
                />
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                    className="accent-emerald-700"
                  />
                  Archivés
                </label>
              </div>
              {hasPermission(effectiveRole, 'register_parcel', catalogOptions, effectivePermissions) && (
                <button
                  type="button"
                  onClick={openCreateParcelModal}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[42px] shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Nouveau colis
                </button>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-3 px-4 font-semibold">Code</th>
                    <th className="py-3 px-4 font-semibold">Trajet</th>
                    <th className="py-3 px-4 font-semibold">Expéditeur / Destinataire</th>
                    <th className="py-3 px-4 font-semibold text-right">Poids</th>
                    <th className="py-3 px-4 font-semibold text-right">Tarif</th>
                    <th className="py-3 px-4 font-semibold">Statut</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredParcels.map((p) => {
                    const meta = PARCEL_STATUS_META[p.status];
                    return (
                      <tr key={p.trackingCode} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{p.trackingCode}</span>
                            {(p.photoCount || 0) > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                <Camera className="w-3 h-3" />
                                {p.photoCount}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {p.originAgencyName} → {p.destinationAgencyName}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div>{p.senderName} → {p.recipientName}</div>
                          <div className="font-mono text-slate-500 tabular-nums">{p.recipientPhone}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-right tabular-nums text-xs">
                          {p.weightKg} kg
                        </td>
                        <td className="py-3 px-4 font-mono text-right tabular-nums text-xs">
                          <div>{formatMGA(p.priceMGA)}</div>
                          <div className="text-slate-500">{PAYMENT_STATUS_LABELS[p.paymentStatus]}</div>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span
                            className={
                              meta.tone === 'emerald'
                                ? 'text-emerald-700'
                                : meta.tone === 'crimson'
                                ? 'text-rose-700'
                                : meta.tone === 'amber'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                            }
                          >
                            {meta.shortLabel}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => void openParcelDetail(p)}
                            className="text-xs font-semibold text-emerald-700 hover:underline px-2 py-1"
                          >
                            Détails
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditParcelModal(p)}
                            className="text-xs font-medium text-slate-700 hover:text-slate-900 px-2 py-1"
                          >
                            Modifier
                          </button>
                          <button
                            type="button"
                            onClick={() => setLabelParcel(p)}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1"
                          >
                            Étiquette
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredParcels.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                        Aucun colis ne correspond à vos critères.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4.4 GESTION DES AGENTS & ROLES */}
        {section === 'agents' && (
          <div className="space-y-6">
            {/* Role Simulation / Visualization Card */}
            <div className="bg-emerald-950 text-white rounded-2xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold flex items-center gap-2">
                    <Eye className="w-4 h-4 text-emerald-400" />
                    Visualisation & simulation par rôle
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Testez instantanément l&apos;interface et les permissions exactes de n&apos;importe quel rôle existant.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <AdaptiveChoiceField
                    dark
                    compact
                    ariaLabel="Choisir le rôle à simuler"
                    value={simRoleSelect}
                    onChange={(val) => setSimRoleSelect(val as UserRole)}
                    options={roleOptions.map((o) => ({ value: o.value, label: o.label }))}
                  />
                  <AdaptiveChoiceField
                    dark
                    compact
                    ariaLabel="Choisir l'agence à simuler"
                    value={simAgencySelect}
                    onChange={setSimAgencySelect}
                    options={agencies.map((a) => ({ value: a.id, label: a.city }))}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewAgencyId(simAgencySelect);
                      setPreviewRole(simRoleSelect);
                      notify(
                        `Simulation du rôle « ${resolveOptionLabel(simRoleSelect, ROLE_LABELS, catalogOptions, 'user_role')} » activée.`,
                        'info'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl min-h-[38px]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Visualiser ce rôle
                  </button>
                </div>
              </div>
            </div>

            {/* Special Agent / Admin Portal Links */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-emerald-700" />
                    Liens d&apos;accès spéciaux (Agent & Admin)
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    La page d&apos;accueil publique masque ces espaces. Toute personne s&apos;inscrivant via le lien Agent devient Agent ; via le lien Admin devient Administrateur.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(portalAccessList.length > 0
                  ? portalAccessList
                  : [
                      { id: 'agent-rn5', role: 'agent' as const, label: 'Portail Spécial Agent', enabled: true },
                      { id: 'admin-rn5', role: 'admin' as const, label: 'Portail Spécial Administration', enabled: true },
                    ]
                ).map((pa) => {
                  const fullUrl = `${window.location.origin}/${pa.id}`;
                  return (
                    <div key={pa.id} className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-bold text-slate-900">{pa.label}</div>
                        <button
                          type="button"
                          onClick={() => {
                            void savePortalAccess({
                              id: pa.id,
                              role: pa.role,
                              label: pa.label,
                              enabled: !pa.enabled,
                            }).then(() => {
                              notify(`Lien ${pa.id} ${!pa.enabled ? 'activé' : 'désactivé'}.`);
                              void loadAllData();
                            });
                          }}
                          className={`text-xs font-semibold px-2.5 py-1 rounded-lg ${
                            pa.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {pa.enabled ? 'Actif' : 'Désactivé'}
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={fullUrl}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(fullUrl);
                            setCopiedPortalId(pa.id);
                            notify(`Lien ${pa.label} copié dans le presse-papiers.`, 'info');
                            setTimeout(() => setCopiedPortalId(null), 2000);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg min-h-[34px] shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedPortalId === pa.id ? 'Copié' : 'Copier'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Utilisateurs, Agents & Permissions ({users.length})</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ajoutez ou modifiez les fiches agents (téléphone, matricule, poste, PIN, adresse, notes), activez/désactivez, bloquez ou supprimez.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={agentSearch}
                    onChange={(e) => setAgentSearch(e.target.value)}
                    placeholder="Rechercher nom, matricule, tél..."
                    className="px-3 py-2 text-xs border border-slate-300 rounded-xl min-h-[40px]"
                  />
                  <button
                    type="button"
                    onClick={openAddAgentModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px] whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Ajouter agent / membre
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {users
                  .filter((u) => {
                    const q = agentSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      u.displayName.toLowerCase().includes(q) ||
                      u.email.toLowerCase().includes(q) ||
                      (u.phone || '').toLowerCase().includes(q) ||
                      (u.badgeNumber || '').toLowerCase().includes(q) ||
                      (u.jobTitle || '').toLowerCase().includes(q)
                    );
                  })
                  .map((u) => {
                    const isSelf = u.uid === firebaseUser.uid;
                    const isSuper = u.role === 'super_admin';
                    return (
                      <div key={u.uid} className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 text-sm">{u.displayName}</span>
                            {u.badgeNumber && (
                              <span className="font-mono text-[11px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded">
                                {u.badgeNumber}
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                u.status === 'active'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : u.status === 'blocked'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {u.status === 'active' ? 'Activé' : u.status === 'blocked' ? 'Bloqué' : 'Désactivé'}
                            </span>
                            {u.jobTitle && (
                              <span className="text-xs text-slate-600">· {u.jobTitle}</span>
                            )}
                            {(u.photoCount || 0) > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                                <Camera className="w-3 h-3" />
                                {u.photoCount}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>{u.email}</span>
                            {u.phone && <span className="font-mono tabular-nums">Tél : {u.phone}</span>}
                            {u.pinCode && <span className="font-mono">PIN : {u.pinCode}</span>}
                            {u.address && <span>Adresse : {u.address}</span>}
                          </div>
                          {u.notes && <div className="text-xs text-slate-500 italic">{u.notes}</div>}
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {u.lastDevice || 'Web'} · Dernière activité : {formatDateTime(u.lastLoginAt)}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <AdaptiveChoiceField
                            compact
                            ariaLabel={`Rôle de ${u.displayName}`}
                            value={u.role}
                            onChange={(val) => {
                              const role = val as UserRole;
                              const defaultPerms = getRoleDefaultPermissions(role, catalogOptions);
                              void updateUserProfileAdmin(u.uid, { role, permissions: defaultPerms }).then(() => {
                                notify(`Rôle et responsabilités mis à jour pour ${u.displayName}`);
                                void loadAllData();
                              });
                            }}
                            selectClassName="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white min-h-[36px]"
                            options={roleOptions.map((o) => ({ value: o.value, label: o.label }))}
                          />

                          <AdaptiveChoiceField
                            compact
                            ariaLabel={`Agence de ${u.displayName}`}
                            value={u.agencyId || ''}
                            onChange={(val) => {
                              const ag = agencies.find((a) => a.id === val);
                              void updateUserProfileAdmin(u.uid, {
                                agencyId: ag?.id || '',
                                agencyName: ag?.name || '',
                              }).then(() => {
                                notify(`Agence mise à jour pour ${u.displayName}`);
                                void loadAllData();
                              });
                            }}
                            selectClassName="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white min-h-[36px]"
                            options={[
                              { value: '', label: 'Aucune agence' },
                              ...agencies.map((a) => ({ value: a.id, label: a.city })),
                            ]}
                          />

                          <button
                            type="button"
                            onClick={() => openEditAgentModal(u)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[36px]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Modifier
                          </button>

                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => {
                              const nextStatus = u.status === 'active' ? 'inactive' : 'active';
                              void updateUserProfileAdmin(u.uid, { status: nextStatus }).then(() => {
                                notify(`${u.displayName} : ${nextStatus === 'active' ? 'Activé' : 'Désactivé'}.`);
                                void loadAllData();
                              });
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg min-h-[36px] disabled:opacity-40 ${
                              u.status === 'active'
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-800'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            {u.status === 'active' ? 'Désactiver' : 'Activer'}
                          </button>

                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => {
                              const nextStatus = u.status === 'blocked' ? 'active' : 'blocked';
                              void updateUserProfileAdmin(u.uid, { status: nextStatus }).then(() => {
                                notify(`${u.displayName} : ${nextStatus === 'blocked' ? 'Bloqué' : 'Débloqué'}.`);
                                void loadAllData();
                              });
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg min-h-[36px] disabled:opacity-40 ${
                              u.status === 'blocked'
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                : 'bg-rose-50 hover:bg-rose-100 text-rose-800'
                            }`}
                          >
                            {u.status === 'blocked' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                            {u.status === 'blocked' ? 'Débloquer' : 'Bloquer'}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPreviewAgencyId(u.agencyId || 'antananarivo');
                              setPreviewRole(u.role);
                            }}
                            title="Simuler ce rôle"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg min-h-[36px]"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Simuler
                          </button>

                          {!isSelf && !isSuper && (
                            confirmDeleteUserId === u.uid ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void deleteUserProfileAdmin(u.uid).then(() => {
                                    setConfirmDeleteUserId(null);
                                    notify(`Membre ${u.displayName} supprimé.`);
                                    void loadAllData();
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-lg min-h-[36px]"
                              >
                                Confirmer ?
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.uid)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[36px]"
                                aria-label={`Supprimer ${u.displayName}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <History className="w-4 h-4 text-emerald-700" />
                Journal récent d&apos;activité & scans
              </div>
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {logs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-center justify-between text-xs gap-4">
                    <div>
                      <span className="font-semibold text-slate-900">{l.actorName}</span>
                      {' · '}
                      <span className="text-slate-600">{l.action}</span>
                      {l.deviceInfo ? <span className="text-slate-400"> ({l.deviceInfo})</span> : null}
                    </div>
                    <span className="font-mono text-slate-500 tabular-nums shrink-0">
                      {formatDateTime(l.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 4.5 GESTION DES AGENCES */}
        {section === 'agencies' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Agences &amp; points de passage</h2>
                <p className="text-xs text-slate-500">
                  Modifiez les informations en pop-up, bloquez, débloquez, ajoutez ou supprimez les agences du réseau.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={agencySearch}
                  onChange={(e) => setAgencySearch(e.target.value)}
                  placeholder="Rechercher ville, code ou nom..."
                  className="px-3 py-2 text-xs border border-slate-300 rounded-xl min-h-[40px] w-56"
                />
                <button
                  type="button"
                  onClick={openAddAgencyModal}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px]"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter une agence
                </button>
              </div>
            </div>

            {agencies.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                Aucune agence enregistrée. Cliquez sur « Ajouter une agence » pour configurer votre réseau.
              </div>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {agencies
                .filter((ag) => {
                  const q = agencySearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    ag.name.toLowerCase().includes(q) ||
                    ag.city.toLowerCase().includes(q) ||
                    ag.code.toLowerCase().includes(q) ||
                    (ag.managerName || '').toLowerCase().includes(q)
                  );
                })
                .map((ag) => (
                  <div key={ag.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-mono font-semibold text-emerald-700">
                            Point {ag.corridorOrder} · {ag.code}
                          </div>
                          <div className="font-bold text-slate-900 text-base">
                            {ag.name}
                          </div>
                          <div className="text-xs text-slate-500">Ville : {ag.city}</div>
                        </div>
                        <span
                          className={`text-xs font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                            ag.isBlocked
                              ? 'bg-rose-50 text-rose-800'
                              : ag.isActive
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {ag.isBlocked ? 'Bloquée' : ag.isActive ? 'Active' : 'Désactivée'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600">{ag.address || 'Adresse non renseignée'}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        Horaires : {ag.openingHours || '07h00 – 17h30'} ({ag.openDays || 'Lun – Sam'}) · Tél : {ag.phone || '—'}
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                        <span>Responsable : <span className="font-medium text-slate-700">{ag.managerName || 'À attribuer'}</span></span>
                        {(ag.photoCount || 0) > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                            <Camera className="w-3 h-3" />
                            {ag.photoCount} photo(s)
                          </span>
                        )}
                      </div>
                      {ag.isBlocked && ag.blockReason && (
                        <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                          Motif blocage : {ag.blockReason}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openEditAgencyModal(ag)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[34px]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Modifier
                      </button>

                      {!ag.isBlocked && (
                        <button
                          type="button"
                          onClick={() => {
                            void saveAgency({ ...ag, isActive: !ag.isActive }, false).then(() => {
                              notify(`Agence ${ag.city} ${!ag.isActive ? 'activée' : 'désactivée'}.`);
                              void loadAllData();
                            });
                          }}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg min-h-[34px] ${
                            ag.isActive
                              ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          {ag.isActive ? 'Désactiver' : 'Activer'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          const nextBlocked = !ag.isBlocked;
                          void saveAgency(
                            {
                              ...ag,
                              isBlocked: nextBlocked,
                              isActive: nextBlocked ? false : true,
                              blockReason: nextBlocked ? ag.blockReason || "Suspendue par l'administration" : '',
                            },
                            false
                          ).then(() => {
                            notify(nextBlocked ? `Agence ${ag.city} bloquée.` : `Agence ${ag.city} débloquée.`);
                            void loadAllData();
                          });
                        }}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg min-h-[34px] ${
                          ag.isBlocked
                            ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                        }`}
                      >
                        {ag.isBlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                        {ag.isBlocked ? 'Débloquer' : 'Bloquer'}
                      </button>

                      {confirmDeleteAgencyId === ag.id ? (
                        <div className="inline-flex items-center gap-1 ml-auto">
                          <button
                            type="button"
                            onClick={() => {
                              void deleteAgency(ag.id).then(() => {
                                setConfirmDeleteAgencyId(null);
                                notify(`Agence ${ag.city} supprimée.`);
                                void loadAllData();
                              });
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-lg min-h-[34px]"
                          >
                            Confirmer
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAgencyId(null)}
                            className="px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg min-h-[34px]"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAgencyId(ag.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[34px] ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
            )}

            {/* Points de contrôle du suivi client */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-700" />
                    Points de contrôle du suivi client ({checkpoints.length})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ces points s&apos;affichent dynamiquement sur la carte de suivi côté client et peuvent être sélectionnés lors du pointage d&apos;un colis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openAddCheckpointModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl min-h-[40px] self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter un point de contrôle
                </button>
              </div>

              {checkpoints.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  Aucun point de contrôle personnalisé configuré (par défaut, le suivi client affiche les agences actives).
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {checkpoints.map((cp) => (
                    <div key={cp.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold px-2 py-0.5 bg-slate-100 text-slate-800 rounded">
                            #{cp.order}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{cp.name}</span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                              cp.isActive !== false ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {cp.isActive !== false ? 'Actif' : 'Masqué'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">
                          Ville : {cp.city}
                          {cp.subtitle ? ` · ${cp.subtitle}` : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditCheckpointModal(cp)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[34px]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void saveCheckpoint({ ...cp, isActive: !(cp.isActive !== false) }, false).then(() => {
                              notify(`Point de contrôle ${cp.name} ${cp.isActive !== false ? 'masqué' : 'activé'}.`);
                              void loadAllData();
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg min-h-[34px]"
                        >
                          <Power className="w-3.5 h-3.5" />
                          {cp.isActive !== false ? 'Masquer' : 'Activer'}
                        </button>
                        {confirmDeleteCheckpointId === cp.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              void deleteCheckpoint(cp.id).then(() => {
                                setConfirmDeleteCheckpointId(null);
                                notify(`Point de contrôle ${cp.name} supprimé.`);
                                void loadAllData();
                              });
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-lg min-h-[34px]"
                          >
                            Confirmer ?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCheckpointId(cp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[34px]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4.6 GESTION DES VEHICULES */}
        {section === 'vehicles' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Flotte &amp; véhicules</h2>
                <p className="text-xs text-slate-500">Gérez les fourgons, camions et taxis-brousse partenaires.</p>
              </div>
              <button
                type="button"
                onClick={openAddVehicleModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[42px]"
              >
                <Plus className="w-4 h-4" />
                Enregistrer un véhicule
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {vehicles.map((v) => {
                const loadedParcels = parcels.filter((p) => p.assignedVehicleId === v.id && p.status !== 'livre' && !p.isArchived);
                const isVehicleActive = v.isActive !== false;
                return (
                  <div
                    key={v.id}
                    className={`bg-white border rounded-2xl p-5 flex flex-col justify-between gap-3 ${
                      isVehicleActive ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-base text-slate-900">{v.plateNumber}</span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                                isVehicleActive ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {isVehicleActive ? 'Actif' : 'Désactivé'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
                            {v.model || resolveOptionLabel(v.type, VEHICLE_TYPE_LABELS, catalogOptions, 'vehicle_type')} ·{' '}
                            {resolveOptionLabel(v.type, VEHICLE_TYPE_LABELS, catalogOptions, 'vehicle_type')} · Capacité {v.capacityKg} kg
                          </div>
                        </div>
                        <AdaptiveChoiceField
                          compact
                          ariaLabel={`Statut du véhicule ${v.plateNumber}`}
                          value={v.status}
                          onChange={(val) => {
                            const st = val as Vehicle['status'];
                            void saveVehicle({ ...v, status: st }, false).then(() => {
                              notify(`Véhicule ${v.plateNumber} -> ${st}`);
                              void loadAllData();
                            });
                          }}
                          options={[
                            { value: 'at_agency', label: 'En agence' },
                            { value: 'in_transit', label: 'En transit' },
                            { value: 'maintenance', label: 'Maintenance' },
                          ]}
                        />
                      </div>
                      <div className="text-xs text-slate-600">
                        Chauffeur : {v.driverName || '—'} ({v.driverPhone || '—'})
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-2">
                        <span>
                          Colis chargés : <span className="font-bold text-slate-900">{loadedParcels.length}</span>
                          {v.gpsDeviceId ? ` · Boîtier GPS prêt : ${v.gpsDeviceId}` : ' · GPS V2 prêt'}
                        </span>
                        {(v.photoCount || 0) > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                            <Camera className="w-3 h-3" />
                            {v.photoCount} photo(s)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openEditVehicleModal(v)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[34px]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Modifier
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextActive = !isVehicleActive;
                          void saveVehicle({ ...v, isActive: nextActive }, false).then(() => {
                            notify(`Véhicule ${v.plateNumber} ${nextActive ? 'activé' : 'désactivé'}.`);
                            void loadAllData();
                          });
                        }}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg min-h-[34px] ${
                          isVehicleActive
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        {isVehicleActive ? 'Désactiver' : 'Activer'}
                      </button>

                      {confirmDeleteVehicleId === v.id ? (
                        <div className="inline-flex items-center gap-1 ml-auto">
                          <button
                            type="button"
                            onClick={() => {
                              void deleteVehicle(v.id).then(() => {
                                setConfirmDeleteVehicleId(null);
                                notify(`Véhicule ${v.plateNumber} supprimé.`);
                                void loadAllData();
                              });
                            }}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-lg min-h-[34px]"
                          >
                            Confirmer
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteVehicleId(null)}
                            className="px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg min-h-[34px]"
                          >
                            Annuler
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteVehicleId(v.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[34px] ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 4.7 GESTION DES CLIENTS */}
        {section === 'customers' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Annuaire des clients ({customers.length})</h2>
                  <p className="text-xs text-slate-500">Ajoutez, modifiez, bloquez ou supprimez des fiches clients.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={custSearch}
                    onChange={(e) => setCustSearch(e.target.value)}
                    placeholder="Rechercher nom, tél, email..."
                    className="px-3.5 py-2 text-sm border border-slate-300 rounded-xl min-h-[40px]"
                  />
                  <button
                    type="button"
                    onClick={openAddCustomerModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px] whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Ajouter client
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {customers
                  .filter(
                    (c) =>
                      !custSearch ||
                      c.fullName.toLowerCase().includes(custSearch.toLowerCase()) ||
                      c.phone.toLowerCase().includes(custSearch.toLowerCase()) ||
                      (c.email || '').toLowerCase().includes(custSearch.toLowerCase())
                  )
                  .map((c) => (
                    <div key={c.id} className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 text-sm">{c.fullName}</span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                              c.isBlocked ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {c.isBlocked ? 'Bloqué' : 'Actif'}
                          </span>
                          {(c.photoCount || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded">
                              <Camera className="w-3 h-3" />
                              {c.photoCount}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                          <span className="font-mono">{c.phone}</span>
                          {c.email && <span>{c.email}</span>}
                          <span>{c.address || 'Adresse non renseignée'}</span>
                          <span>· {c.totalParcels || 0} envois</span>
                        </div>
                        {c.notes && <div className="text-xs text-slate-500 italic">{c.notes}</div>}
                        {c.isBlocked && c.blockReason && (
                          <div className="text-xs text-rose-700">Motif blocage : {c.blockReason}</div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditCustomerModal(c)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[36px]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void saveCustomer(
                              {
                                ...c,
                                isBlocked: !c.isBlocked,
                                blockReason: !c.isBlocked ? c.blockReason || 'Blocage administratif' : '',
                              },
                              false
                            ).then(() => {
                              notify(c.isBlocked ? 'Client débloqué.' : 'Client bloqué.');
                              void loadAllData();
                            });
                          }}
                          className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg min-h-[36px] ${
                            c.isBlocked
                              ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          {c.isBlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                          {c.isBlocked ? 'Débloquer' : 'Bloquer'}
                        </button>
                        {confirmDeleteCustId === c.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              void deleteCustomer(c.id).then(() => {
                                setConfirmDeleteCustId(null);
                                notify(`Client ${c.fullName} supprimé.`);
                                void loadAllData();
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-lg min-h-[36px]"
                          >
                            Confirmer ?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCustId(c.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[36px]"
                            aria-label={`Supprimer ${c.fullName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Supprimer
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                {customers.length === 0 && (
                  <p className="py-6 text-sm text-slate-500 text-center">Aucun client enregistré.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 4.8 TARIFS & PAIEMENTS */}
        {section === 'tariffs' && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Grilles tarifaires ({tariffs.length})</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ajoutez autant de grilles de prix que nécessaire, modifiez les montants et cliquez sur &laquo; Valider &raquo; pour enregistrer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openAddTariffModal}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[42px] self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter une grille de prix
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {tariffs.length === 0 && (
                  <p className="py-6 text-sm text-slate-500 text-center">
                    Aucune grille tarifaire enregistrée. Cliquez sur « Ajouter une grille de prix » pour commencer.
                  </p>
                )}
                {tariffs.map((t) => {
                  const draft = tariffDrafts[t.id] || t;
                  const updateDraft = (patch: Partial<Tariff>) => {
                    setTariffDrafts((prev) => ({
                      ...prev,
                      [t.id]: { ...(prev[t.id] || t), ...patch },
                    }));
                  };
                  return (
                    <div key={t.id} className="py-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-slate-900">{draft.label}</span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                draft.isActive !== false
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {draft.isActive !== false ? 'Actif' : 'Masqué'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                            Base : {formatMGA(draft.basePriceMGA)} · Kilo : {formatMGA(draft.pricePerKgMGA)} · Fragile : +{formatMGA(draft.fragileSurchargeMGA || 0)} · Vol : {formatMGA(draft.pricePerVolumeM3MGA || 0)}/m³
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditTariffModal(draft)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg min-h-[36px]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Modifier tout
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void saveTariff(draft).then(() => {
                                notify(`Grille « ${draft.label} » validée et enregistrée.`);
                                void loadAllData();
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg min-h-[36px]"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Valider
                          </button>
                          {confirmDeleteTariffId === t.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                void deleteTariff(t.id).then(() => {
                                  setConfirmDeleteTariffId(null);
                                  notify(`Grille ${t.label} supprimée.`);
                                  void loadAllData();
                                });
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-lg min-h-[36px]"
                            >
                              Confirmer ?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTariffId(t.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg min-h-[36px]"
                              aria-label={`Supprimer ${t.label}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Base (MGA)</label>
                          <input
                            type="number"
                            min={0}
                            value={draft.basePriceMGA}
                            onChange={(e) => updateDraft({ basePriceMGA: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Par kg (MGA)</label>
                          <input
                            type="number"
                            min={0}
                            value={draft.pricePerKgMGA}
                            onChange={(e) => updateDraft({ pricePerKgMGA: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Fragile (+MGA)</label>
                          <input
                            type="number"
                            min={0}
                            value={draft.fragileSurchargeMGA || 0}
                            onChange={(e) => updateDraft({ fragileSurchargeMGA: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Promo (%)</label>
                          <input
                            type="number"
                            min={0}
                            max={90}
                            value={draft.promoDiscountPercent || 0}
                            onChange={(e) => updateDraft({ promoDiscountPercent: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">Délai (heures)</label>
                          <input
                            type="number"
                            min={1}
                            value={draft.estimatedHours || 24}
                            onChange={(e) => updateDraft({ estimatedHours: Number(e.target.value) })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg min-h-[36px]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* 4.9 RAPPORTS & LITIGES */}
        {section === 'reports' && (
          <div className="space-y-6">
            {hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Rapports & Exports</h2>
                  <p className="text-xs text-slate-500">Filtrez par période, agence et destination puis exportez.</p>
                </div>
                <div className="flex flex-wrap gap-2 no-print">
                  <button
                    type="button"
                    onClick={() => exportCsvOrExcel('csv')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl min-h-[40px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportCsvOrExcel('xls')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl min-h-[40px]"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const reportRows = parcels.filter((p) => {
                        if (repAgency !== 'all' && p.originAgencyId !== repAgency) return false;
                        if (repDest !== 'all' && p.destinationAgencyId !== repDest) return false;
                        return true;
                      });
                      downloadAdminReportPdf({
                        parcels: reportRows,
                        deliveredCount: kpis.delivered,
                        delayedCount: kpis.delayed,
                        alertCount: kpis.lostOrAlert,
                        revenuePaidMGA: kpis.revenuePaid,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl min-h-[40px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Télécharger PDF
                  </button>
                  <button
                    type="button"
                    onClick={downloadCahierDesChargesPdf}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl min-h-[40px]"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Cahier des charges PDF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Période</label>
                  <AdaptiveChoiceField
                    ariaLabel="Période du rapport"
                    value={String(repDays)}
                    onChange={(val) => setRepDays(Number(val))}
                    options={[
                      { value: '7', label: '7 derniers jours' },
                      { value: '30', label: '30 derniers jours' },
                      { value: '365', label: 'Année en cours' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Agence départ</label>
                  <AdaptiveChoiceField
                    ariaLabel="Filtrer par agence de départ"
                    value={repAgency}
                    onChange={setRepAgency}
                    selectClassName="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                    options={[
                      { value: 'all', label: 'Toutes agences départ' },
                      ...agencies.map((a) => ({ value: a.id, label: a.name })),
                    ]}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Destination</label>
                  <AdaptiveChoiceField
                    ariaLabel="Filtrer par destination"
                    value={repDest}
                    onChange={setRepDest}
                    selectClassName="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                    options={[
                      { value: 'all', label: 'Toutes destinations' },
                      ...agencies.map((a) => ({ value: a.id, label: a.name })),
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-xs text-slate-500">Livrés à temps</div>
                  <div className="text-xl font-bold font-mono text-emerald-700 tabular-nums">{kpis.delivered}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-xs text-slate-500">En retard</div>
                  <div className="text-xl font-bold font-mono text-amber-700 tabular-nums">{kpis.delayed}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-xs text-slate-500">Perdus / Incidents</div>
                  <div className="text-xl font-bold font-mono text-rose-700 tabular-nums">{kpis.lostOrAlert}</div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl">
                  <div className="text-xs text-slate-500">Revenus payés</div>
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">{formatMGA(kpis.revenuePaid)}</div>
                </div>
              </div>
            </div>
            )}

            {/* Suivi de caisse journalier par agence & mode de paiement */}
            {hasPermission(effectiveRole, 'view_reports', catalogOptions, effectivePermissions) && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Wallet className="w-5 h-5 text-emerald-700" />
                    Suivi de caisse journalier par agence &amp; mode de paiement
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Contrôlez les encaissements réels (Espèces, MVola, Orange Money, Airtel Money) et les montants restants à percevoir.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadCashClosurePdf({
                      periodLabel: cashSummary.periodLabel,
                      agencyLabel: cashSummary.agencyLabel,
                      totalBilledMGA: cashSummary.totalBilledMGA,
                      totalPaidMGA: cashSummary.totalPaidMGA,
                      totalPartialMGA: cashSummary.totalPartialMGA,
                      totalUnpaidMGA: cashSummary.totalUnpaidMGA,
                      byMethod: cashSummary.byMethod,
                      byAgency: cashSummary.byAgency,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl min-h-[40px] shrink-0"
                >
                  <FileText className="w-4 h-4" />
                  PDF Clôture de caisse
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Période de caisse</label>
                  <select
                    value={cashPeriod}
                    onChange={(e) => setCashPeriod(e.target.value as typeof cashPeriod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                  >
                    <option value="today">Aujourd&apos;hui</option>
                    <option value="yesterday">Hier</option>
                    <option value="7d">7 derniers jours</option>
                    <option value="30d">30 derniers jours</option>
                    <option value="custom">Date précise...</option>
                  </select>
                </div>

                {cashPeriod === 'custom' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Choisir la date</label>
                    <input
                      type="date"
                      value={cashCustomDate}
                      onChange={(e) => setCashCustomDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Agence d&apos;origine</label>
                  <select
                    value={cashAgencyId}
                    onChange={(e) => setCashAgencyId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl min-h-[42px] bg-white"
                  >
                    <option value="all">Toutes les agences</option>
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.city})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 bg-slate-50 rounded-xl">
                  <div className="text-xs text-slate-500">Total facturé ({cashSummary.count} colis)</div>
                  <div className="text-lg font-bold font-mono text-slate-900 tabular-nums mt-0.5">
                    {formatMGA(cashSummary.totalBilledMGA)}
                  </div>
                </div>
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <div className="text-xs text-emerald-800">Encaissé (Payé)</div>
                  <div className="text-lg font-bold font-mono text-emerald-900 tabular-nums mt-0.5">
                    {formatMGA(cashSummary.totalPaidMGA)}
                  </div>
                </div>
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl">
                  <div className="text-xs text-amber-800">Partiellement payé</div>
                  <div className="text-lg font-bold font-mono text-amber-900 tabular-nums mt-0.5">
                    {formatMGA(cashSummary.totalPartialMGA)}
                  </div>
                </div>
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl">
                  <div className="text-xs text-rose-800">Reste à encaisser</div>
                  <div className="text-lg font-bold font-mono text-rose-900 tabular-nums mt-0.5">
                    {formatMGA(cashSummary.totalUnpaidMGA)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                    Par mode de paiement
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {cashSummary.byMethod.map((row) => (
                      <div key={row.label} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900">{row.label}</div>
                          <div className="text-slate-500">{row.count} colis</div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div className="font-bold text-emerald-800">{formatMGA(row.paidMGA)}</div>
                          {row.pendingMGA > 0 && (
                            <div className="text-[11px] text-amber-700">Attente : {formatMGA(row.pendingMGA)}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                    Par agence
                  </div>
                  {cashSummary.byAgency.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">Aucun mouvement sur cette période.</div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {cashSummary.byAgency.map((ag) => (
                        <div key={ag.agencyName} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">{ag.agencyName}</div>
                            <div className="text-slate-500">{ag.count} colis</div>
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-bold text-emerald-800">{formatMGA(ag.paidMGA)}</div>
                            {ag.pendingMGA > 0 && (
                              <div className="text-[11px] text-amber-700">À percevoir : {formatMGA(ag.pendingMGA)}</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            )}

            {/* Litiges */}
            {hasPermission(effectiveRole, 'manage_disputes', catalogOptions, effectivePermissions) && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                <ShieldAlert className="w-5 h-5 text-amber-600" />
                Litiges & réclamations clients ({disputes.length})
              </div>
              {disputes.length === 0 ? (
                <p className="text-sm text-slate-500">Aucun litige signalé pour l&apos;instant.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {disputes.map((d) => {
                    const replyValue = disputeReplyDrafts[d.id] ?? '';
                    const actorName = profile?.displayName || firebaseUser.displayName || 'Admin';
                    return (
                      <div key={d.id} className="py-4 space-y-3">
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                          <div className="space-y-1 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-mono font-bold text-slate-900">{d.trackingCode}</span>
                              <span>· {d.reporterName} ({d.reporterPhone || '—'})</span>
                              <span>· {d.reason}</span>
                              <span
                                className={`px-2 py-0.5 rounded font-semibold ${
                                  d.status === 'resolu'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : d.status === 'rejete'
                                    ? 'bg-rose-100 text-rose-800'
                                    : d.status === 'en_cours'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-200 text-slate-800'
                                }`}
                              >
                                {d.status === 'resolu'
                                  ? 'Résolu'
                                  : d.status === 'rejete'
                                  ? 'Rejeté'
                                  : d.status === 'en_cours'
                                  ? 'En cours'
                                  : 'Ouvert'}
                              </span>
                            </div>
                            <p className="text-sm text-slate-800">{d.description}</p>
                            <div className="pt-1">
                              {disputePhotosMap[d.id] ? (
                                disputePhotosMap[d.id].length === 0 ? (
                                  <span className="text-[11px] text-slate-500">Aucune photo jointe.</span>
                                ) : (
                                  <div className="flex flex-wrap gap-2 mt-1">
                                    {disputePhotosMap[d.id].map((ph) => (
                                      <img
                                        key={ph.id}
                                        src={ph.dataUrl}
                                        alt={ph.fileName || 'Photo litige'}
                                        className="h-20 w-20 rounded-lg border border-slate-200 object-cover"
                                      />
                                    ))}
                                  </div>
                                )
                              ) : (
                                <button
                                  type="button"
                                  disabled={loadingDisputePhotosId === d.id}
                                  onClick={() => {
                                    setLoadingDisputePhotosId(d.id);
                                    void fetchDisputePhotos(d.id)
                                      .then((rows) => {
                                        setDisputePhotosMap((prev) => ({ ...prev, [d.id]: rows }));
                                      })
                                      .finally(() => setLoadingDisputePhotosId(null));
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                                >
                                  <Camera className="w-3.5 h-3.5" />
                                  {loadingDisputePhotosId === d.id ? 'Chargement photos...' : 'Voir photos jointes'}
                                </button>
                              )}
                            </div>
                            {d.resolutionNote && (
                              <div className="mt-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-950">
                                <span className="font-semibold">
                                  Réponse {d.resolvedByName ? `(${d.resolvedByName})` : 'administration'} :{' '}
                                </span>
                                {d.resolutionNote}
                              </div>
                            )}
                          </div>

                          {/* Status radio group (4 choices -> radio buttons) */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <AdaptiveChoiceField
                              compact
                              ariaLabel={`Statut du litige ${d.trackingCode}`}
                              value={d.status}
                              onChange={(val) => {
                                const st = val as Dispute['status'];
                                void updateDisputeStatus(
                                  d.id,
                                  st,
                                  d.resolutionNote || `Traité par ${actorName}`,
                                  firebaseUser.uid,
                                  actorName
                                ).then(() => {
                                  notify(`Litige ${d.trackingCode} -> ${st}`);
                                  void loadAllData();
                                });
                              }}
                              options={[
                                { value: 'ouvert', label: 'Ouvert' },
                                { value: 'en_cours', label: 'En cours' },
                                { value: 'resolu', label: 'Résolu' },
                                { value: 'rejete', label: 'Rejeté' },
                              ]}
                            />
                          </div>
                        </div>

                        {/* Textual Reply Form */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!replyValue.trim()) return;
                            const nextStatus = d.status === 'ouvert' ? 'en_cours' : d.status;
                            void updateDisputeStatus(
                              d.id,
                              nextStatus,
                              replyValue.trim(),
                              firebaseUser.uid,
                              actorName
                            ).then(() => {
                              setDisputeReplyDrafts((prev) => ({ ...prev, [d.id]: '' }));
                              notify(`Réponse envoyée pour le litige ${d.trackingCode}.`);
                              void loadAllData();
                            });
                          }}
                          className="flex flex-col sm:flex-row gap-2"
                        >
                          <input
                            type="text"
                            value={replyValue}
                            onChange={(e) =>
                              setDisputeReplyDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))
                            }
                            placeholder="Écrire une réponse textuelle au client (ex. Colis localisé à Toamasina, livraison prévue demain)..."
                            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600 min-h-[38px]"
                          />
                          <button
                            type="submit"
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl min-h-[38px] whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Envoyer la réponse
                          </button>
                        </form>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            )}
          </div>
        )}

        {/* 4.10 EXPLOITATION RN5, DÉPARTS PUBLICS, FINANCES & B2B */}
        {section === 'extensions' && (
          <AdminExtensionsPanel
            agencies={agencies}
            vehicles={vehicles}
            parcels={parcels}
            customers={customers}
            actorUid={firebaseUser.uid}
            actorName={profile?.displayName || firebaseUser.displayName || 'Admin'}
            actorRole={effectiveRole}
            notify={notify}
            onRefreshParcels={loadAllData}
          />
        )}

        {/* 4.11 LISTES & PERSONNALISATION */}
        {section === 'lists' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <SlidersHorizontal className="w-5 h-5 text-emerald-700" />
                  Listes & Personnalisation
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Espace centralisé pour contrôler, ajouter, renommer, supprimer ou réactiver les choix des formulaires (Modes de transport, Paiement, Rôles membres et Véhicules).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(
                  [
                    {
                      category: 'transport_mode',
                      title: 'Modes de transport',
                      builtins: TRANSPORT_MODE_LABELS,
                    },
                    {
                      category: 'payment_method',
                      title: 'Modes de paiement',
                      builtins: PAYMENT_METHOD_LABELS,
                    },
                    {
                      category: 'user_role',
                      title: 'Rôles membres',
                      builtins: ROLE_LABELS,
                    },
                    {
                      category: 'vehicle_type',
                      title: 'Types de véhicule',
                      builtins: VEHICLE_TYPE_LABELS,
                    },
                  ] as Array<{
                    category: CatalogOptionCategory;
                    title: string;
                    builtins: Record<string, string>;
                  }>
                ).map((meta) => {
                  const listItems = buildManageableOptionList(meta.builtins, catalogOptions, meta.category);
                  const activeCount = listItems.filter((i) => i.isActive).length;
                  const customCount = listItems.filter((i) => !i.isBuiltin).length;
                  const selected = newCatalogCategory === meta.category;
                  return (
                    <button
                      key={meta.category}
                      type="button"
                      onClick={() => {
                        setNewCatalogCategory(meta.category);
                        setEditingCatalogItem(null);
                      }}
                      className={`text-left p-4 rounded-xl border transition-all ${
                        selected
                          ? 'bg-emerald-50 border-emerald-600 shadow-sm'
                          : 'bg-slate-50 border-slate-200 hover:bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-700">{meta.title}</div>
                      <div className="mt-1.5 flex items-baseline gap-2">
                        <span className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                          {activeCount}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          actif(s) / {listItems.length} total
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-emerald-700 font-medium">
                        {customCount} ajouté(s) · {selected ? 'Sélectionné' : 'Cliquer pour gérer'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {renderCustomCatalogCard('Contrôle complet des éléments de la liste sélectionnée')}
          </div>
        )}
      </div>

      {/* Parcel Detail & Audit Drawer */}
      {selectedParcel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex justify-end">
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto p-6 space-y-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <div className="font-mono text-xl font-bold text-slate-900">{selectedParcel.trackingCode}</div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Reçu {selectedParcel.receiptNumber} · Créé le {formatDateTime(selectedParcel.createdAt)}
                </div>
              </div>
              <button
                type="button"
                onClick={closeParcelDetail}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-xl">
              <div><span className="text-slate-500">Départ :</span> <span className="font-semibold">{selectedParcel.originAgencyName}</span></div>
              <div><span className="text-slate-500">Destination :</span> <span className="font-semibold">{selectedParcel.destinationAgencyName}</span></div>
              <div><span className="text-slate-500">Expéditeur :</span> <span className="font-semibold">{selectedParcel.senderName} ({selectedParcel.senderPhone})</span></div>
              <div><span className="text-slate-500">Destinataire :</span> <span className="font-semibold">{selectedParcel.recipientName} ({selectedParcel.recipientPhone})</span></div>
              <div><span className="text-slate-500">Contenu :</span> <span className="font-semibold">{selectedParcel.contentDescription}</span></div>
              <div><span className="text-slate-500">Poids / Nb :</span> <span className="font-semibold tabular-nums">{selectedParcel.weightKg} kg · {selectedParcel.parcelCount} colis</span></div>
              <div><span className="text-slate-500">Tarif :</span> <span className="font-mono font-bold tabular-nums">{formatMGA(selectedParcel.priceMGA)} ({PAYMENT_STATUS_LABELS[selectedParcel.paymentStatus]})</span></div>
              <div><span className="text-slate-500">Véhicule :</span> <span className="font-mono">{selectedParcel.assignedVehiclePlate || 'Non affecté'}</span></div>
              {selectedParcel.pickupCode && (
                <div className="col-span-2 flex items-center gap-2 pt-2 border-t border-slate-200">
                  <KeyRound className="w-4 h-4 text-emerald-700" />
                  <span className="text-slate-600">Code secret de retrait destinataire :</span>
                  <span className="font-mono font-bold text-sm text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-lg">
                    {selectedParcel.pickupCode}
                  </span>
                </div>
              )}
            </div>

            {/* Quick Actions: Edit, PDF Movements, Label, Notifications, Mobile Money */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openEditParcelModal(selectedParcel)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl min-h-[40px]"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Modifier la fiche
              </button>
              <button
                type="button"
                onClick={() => setPrintMovementsParcel({ parcel: selectedParcel, events: selectedEvents })}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl min-h-[40px]"
              >
                <FileText className="w-3.5 h-3.5" />
                Mouvements PDF
              </button>
              <button
                type="button"
                onClick={() => setLabelParcel(selectedParcel)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-xl min-h-[40px]"
              >
                <Printer className="w-3.5 h-3.5" />
                Étiquette QR & Code-barres
              </button>
              <button
                type="button"
                onClick={() => void handleSendTrackingNotification('whatsapp')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-emerald-50 text-emerald-900 hover:bg-emerald-100 rounded-xl min-h-[40px]"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Lien WhatsApp
              </button>
              <button
                type="button"
                onClick={() => void handleSendTrackingNotification('sms')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-800 rounded-xl min-h-[40px]"
              >
                Envoyer SMS
              </button>
              <button
                type="button"
                onClick={() => void handleInitMobileMoney('mvola')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-800 rounded-xl min-h-[40px]"
              >
                MVola API
              </button>
            </div>

            {notifResult && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-2">
                <div className="whitespace-pre-line">{notifResult.preview}</div>
                <div className="flex flex-wrap gap-3">
                  {notifResult.waLink && (
                    <a
                      href={notifResult.waLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-semibold underline"
                    >
                      Ouvrir dans WhatsApp
                    </a>
                  )}
                  {notifResult.smsLink && (
                    <a
                      href={notifResult.smsLink}
                      className="inline-block font-semibold underline"
                    >
                      Ouvrir SMS
                    </a>
                  )}
                </div>
              </div>
            )}

            {mmResult && (
              <div className="p-3 bg-slate-100 rounded-xl text-xs font-mono text-slate-800">
                {mmResult}
              </div>
            )}

            {/* Delivery proof images if present */}
            {(selectedParcel.deliveryPhotoDataUrl || selectedParcel.recipientSignatureDataUrl) && (
              <div className="grid grid-cols-2 gap-3">
                {selectedParcel.deliveryPhotoDataUrl && (
                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-1">Photo de livraison</div>
                    <img src={selectedParcel.deliveryPhotoDataUrl} alt="Livraison" className="rounded-xl border border-slate-200 max-h-40 object-cover" />
                  </div>
                )}
                {selectedParcel.recipientSignatureDataUrl && (
                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-1">Signature réceptionnaire</div>
                    <img src={selectedParcel.recipientSignatureDataUrl} alt="Signature" className="rounded-xl border border-slate-200 max-h-40 bg-slate-50" />
                  </div>
                )}
              </div>
            )}

            {/* Attached parcel photos gallery */}
            {selectedParcelPhotos.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-emerald-700" />
                  Photos jointes au colis ({selectedParcelPhotos.length})
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {selectedParcelPhotos.map((ph) => (
                    <img
                      key={ph.id}
                      src={ph.dataUrl}
                      alt={ph.fileName || 'Photo colis'}
                      className="rounded-xl border border-slate-200 aspect-square object-cover bg-slate-50"
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Manual Override Form with Mandatory Justification & Checkpoint Selection */}
            {hasPermission(effectiveRole, 'override_status', catalogOptions, effectivePermissions) && (
              <form onSubmit={handleManualOverride} className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="text-xs font-bold text-slate-900">
                  Nouveau point de contrôle / correction manuelle du statut
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Nouveau statut</label>
                    <AdaptiveChoiceField
                      ariaLabel="Nouveau statut du colis"
                      value={overrideStatus}
                      onChange={(val) => setOverrideStatus(val as ParcelStatus)}
                      selectClassName="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      options={Object.entries(PARCEL_STATUS_META).map(([k, m]) => ({
                        value: k,
                        label: m.label,
                      }))}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Point de contrôle</label>
                    <AdaptiveChoiceField
                      ariaLabel="Point de contrôle"
                      value={overrideCheckpointMode}
                      onChange={setOverrideCheckpointMode}
                      selectClassName="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      options={[
                        { value: '__agency__', label: 'Choisir une agence' },
                        ...checkpoints.map((cp) => ({
                          value: cp.id,
                          label: `Point #${cp.order} : ${cp.name} (${cp.city})`,
                        })),
                        { value: '__custom__', label: '+ Saisir un point de contrôle libre' },
                      ]}
                    />
                  </div>
                </div>
                {overrideCheckpointMode === '__agency__' && (
                  <AdaptiveChoiceField
                    ariaLabel="Agence du point de contrôle"
                    value={overrideAgencyId}
                    onChange={setOverrideAgencyId}
                    selectClassName="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    options={agencies.map((a) => ({ value: a.id, label: a.name }))}
                  />
                )}
                {overrideCheckpointMode === '__custom__' && (
                  <input
                    required
                    minLength={2}
                    value={overrideCustomCheckpoint}
                    onChange={(e) => setOverrideCustomCheckpoint(e.target.value)}
                    placeholder="Ex. Soanierana-Ivongo — Embarcadère"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                )}
                <input
                  required
                  minLength={5}
                  value={overrideJustification}
                  onChange={(e) => setOverrideJustification(e.target.value)}
                  placeholder="Justification obligatoire de l'étape / correction..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void archiveOrDeleteParcel(selectedParcel.trackingCode, 'archive', {
                          uid: firebaseUser.uid,
                          displayName: profile?.displayName || 'Admin',
                          role: effectiveRole,
                        }).then(() => {
                          setSelectedParcel(null);
                          notify('Colis archivé.');
                          void loadAllData();
                        });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Archiver
                    </button>
                    {hasPermission(effectiveRole, 'delete_parcel', catalogOptions, effectivePermissions) && (
                      <button
                        type="button"
                        onClick={() => {
                          void archiveOrDeleteParcel(selectedParcel.trackingCode, 'delete', {
                            uid: firebaseUser.uid,
                            displayName: profile?.displayName || 'Super Admin',
                            role: effectiveRole,
                          }).then(() => {
                            setSelectedParcel(null);
                            notify('Colis supprimé définitivement.');
                            void loadAllData();
                          });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-2 text-xs text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Supprimer
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                  >
                    Appliquer la correction
                  </button>
                </div>
              </form>
            )}

            {/* Full Audit Trail */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-900">Historique complet & traçabilité agent</h4>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl px-4">
                {selectedEvents.map((ev) => (
                  <div key={ev.id} className="py-3 text-xs space-y-0.5">
                    <div className="flex items-center justify-between font-semibold text-slate-900">
                      <span>{ev.statusLabel}</span>
                      <span className="font-mono text-slate-500 tabular-nums">{formatDateTime(ev.createdAt)}</span>
                    </div>
                    <div className="text-slate-600">
                      {ev.checkpointName} · Agent : {ev.actorName} ({ev.actorRole}) · {ev.scanMethod.toUpperCase()}
                    </div>
                    {ev.justification && <div className="text-amber-800">Justification : {ev.justification}</div>}
                    {ev.note && <div className="text-slate-500">{ev.note}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Parcel Pop-up Modal (Well-fitted, scrollable inner body, zero overflow) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleAdminSaveParcel}
            className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {editingParcel
                    ? `Modifier le colis ${editingParcel.trackingCode}`
                    : 'Enregistrer un colis (Administration)'}
                </h3>
                <p className="text-xs text-slate-500">
                  {editingParcel
                    ? 'Mettez à jour les coordonnées, le contenu, le véhicule ou le règlement.'
                    : 'Numérotation journalière automatique YYMMDD-XXXX (1 à 5000).'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setEditingParcel(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-slate-100 rounded-lg text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div className={agencies.length <= 4 ? 'sm:col-span-3' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence départ</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence départ"
                  value={cOrigin}
                  onChange={setCOrigin}
                  options={agencies.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
              <div className={agencies.length <= 4 ? 'sm:col-span-3' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence destination</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence destination"
                  value={cDest}
                  onChange={setCDest}
                  options={agencies.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
              {createRoutePreview.length > 0 && (
                <div className="sm:col-span-3 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-emerald-800">Points de transit prévus :</span>
                  {createRoutePreview.map((stop, idx) => (
                    <React.Fragment key={`${stop.id}-${idx}`}>
                      <span className="font-medium">{stop.city}</span>
                      {idx < createRoutePreview.length - 1 && (
                        <span className="text-emerald-600" aria-hidden="true">→</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              )}
              <div
                className={
                  vehicles.filter((v) => v.isActive !== false || v.id === cVehicleId).length <= 3
                    ? 'sm:col-span-3'
                    : ''
                }
              >
                <label className="block text-xs font-medium text-slate-700 mb-1">Véhicule affecté</label>
                <AdaptiveChoiceField
                  ariaLabel="Véhicule affecté"
                  value={cVehicleId}
                  onChange={setCVehicleId}
                  options={[
                    { value: '', label: 'Non affecté' },
                    ...vehicles
                      .filter((v) => v.isActive !== false || v.id === cVehicleId)
                      .map((v) => ({
                        value: v.id,
                        label: `${v.plateNumber}${v.driverName ? ` (${v.driverName})` : ''}`,
                      })),
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet expéditeur</label>
                <input required value={cSender} onChange={(e) => setCSender(e.target.value)} placeholder="Nom expéditeur" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone expéditeur</label>
                <input required value={cSenderPhone} onChange={(e) => setCSenderPhone(e.target.value)} placeholder="+261 ..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Point de retrait</label>
                <input value={cPickup} onChange={(e) => setCPickup(e.target.value)} placeholder="Point de retrait" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet destinataire</label>
                <input required value={cRecipient} onChange={(e) => setCRecipient(e.target.value)} placeholder="Nom destinataire" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone destinataire</label>
                <input required value={cRecipientPhone} onChange={(e) => setCRecipientPhone(e.target.value)} placeholder="+261 ..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Adresse de livraison</label>
                <input value={cAddress} onChange={(e) => setCAddress(e.target.value)} placeholder="Adresse livraison" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Description du contenu</label>
                <input required value={cContent} onChange={(e) => setCContent(e.target.value)} placeholder="Contenu détaillé" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dimensions (L×l×H)</label>
                <input value={cDims} onChange={(e) => setCDims(e.target.value)} placeholder="40x30x25" className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre de colis</label>
                <input type="number" min={1} value={cCount} onChange={(e) => setCCount(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Poids (kg)</label>
                <input type="number" min={0.5} step={0.5} value={cWeight} onChange={(e) => setCWeight(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Valeur déclarée (MGA)</label>
                <input type="number" min={0} step={10000} value={cDeclared} onChange={(e) => setCDeclared(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Mode de transport</label>
                <AdaptiveChoiceField
                  ariaLabel="Mode de transport"
                  value={cMode}
                  onChange={(val) => setCMode(val as TransportMode)}
                  options={transportModeOptions.map((o) => ({ value: o.value, label: o.label }))}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Mode de paiement</label>
                <AdaptiveChoiceField
                  ariaLabel="Mode de paiement"
                  value={cPayMethod}
                  onChange={(val) => setCPayMethod(val as PaymentMethod)}
                  options={paymentMethodOptions.map((o) => ({ value: o.value, label: o.label }))}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">Statut paiement</label>
                <AdaptiveChoiceField
                  ariaLabel="Statut du paiement"
                  value={cPayStatus}
                  onChange={(val) => setCPayStatus(val as PaymentStatus)}
                  options={Object.entries(PAYMENT_STATUS_LABELS).map(([k, lbl]) => ({
                    value: k,
                    label: lbl,
                  }))}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Commentaires internes</label>
                <input value={cComments} onChange={(e) => setCComments(e.target.value)} placeholder="Instructions ou notes internes" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 pt-4">
                <input type="checkbox" checked={cFragile} onChange={(e) => setCFragile(e.target.checked)} className="accent-emerald-700 w-4 h-4" />
                Colis fragile
              </label>
              <div className="sm:col-span-3 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos du colis (illimité, facultatif)"
                  existingPhotos={modalExistingPhotos}
                  pendingPhotos={modalPendingPhotos}
                  removedExistingIds={modalRemovedPhotoIds}
                  loading={loadingModalPhotos}
                  onAddPending={(items) => setModalPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setModalPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={(photoId) =>
                    setModalRemovedPhotoIds((prev) =>
                      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
                    )
                  }
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="font-mono font-bold text-slate-900 tabular-nums text-sm">
                Frais calculés : {formatMGA(computedCreatePrice)}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    setEditingParcel(null);
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingWithPhotos}
                  className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl min-h-[42px]"
                >
                  {savingWithPhotos
                    ? 'Enregistrement...'
                    : editingParcel
                    ? 'Enregistrer les modifications'
                    : 'Créer & générer QR + Code-barres'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Vehicle Pop-up Modal */}
      {showVehicleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingWithPhotos(true);
              try {
                const targetId = editingVehicle
                  ? editingVehicle.id
                  : `VEH-${Date.now().toString(36).toUpperCase()}`;
                await saveVehicle(
                  {
                    id: targetId,
                    plateNumber: newVehiclePlate.toUpperCase(),
                    model: newVehicleModel,
                    type: newVehicleType,
                    capacityKg: newVehicleCap,
                    driverName: newVehicleDriver,
                    driverPhone: newVehiclePhone,
                    currentAgencyId: editingVehicle?.currentAgencyId || agencies[0]?.id || 'antananarivo',
                    nextAgencyId: editingVehicle?.nextAgencyId || agencies[agencies.length - 1]?.id || 'toamasina',
                    status: editingVehicle?.status || 'at_agency',
                    gpsDeviceId: newVehicleGps,
                    isActive: editingVehicle ? editingVehicle.isActive !== false : true,
                  },
                  !editingVehicle
                );
                await syncModalPhotosIfNeeded('vehicles', targetId);
                setNewVehiclePlate('');
                setNewVehicleModel('');
                setNewVehicleDriver('');
                setNewVehiclePhone('');
                setNewVehicleGps('');
                setEditingVehicle(null);
                resetModalPhotos();
                setShowVehicleModal(false);
                notify(editingVehicle ? 'Véhicule mis à jour.' : 'Véhicule enregistré.');
                await loadAllData();
              } finally {
                setSavingWithPhotos(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingVehicle ? `Modifier véhicule : ${editingVehicle.plateNumber}` : 'Enregistrer un véhicule'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowVehicleModal(false);
                  setEditingVehicle(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Immatriculation</label>
                <input required value={newVehiclePlate} onChange={(e) => setNewVehiclePlate(e.target.value)} placeholder="ex. 5541 TBC" className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Modèle</label>
                <input value={newVehicleModel} onChange={(e) => setNewVehicleModel(e.target.value)} placeholder="ex. Sprinter 4x4" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Type de véhicule</label>
                <AdaptiveChoiceField
                  ariaLabel="Type de véhicule"
                  value={newVehicleType}
                  onChange={(val) => setNewVehicleType(val as Vehicle['type'])}
                  options={vehicleTypeOptions.map((o) => ({ value: o.value, label: o.label }))}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Capacité (kg)</label>
                <input type="number" min={50} value={newVehicleCap} onChange={(e) => setNewVehicleCap(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom chauffeur</label>
                <input value={newVehicleDriver} onChange={(e) => setNewVehicleDriver(e.target.value)} placeholder="Nom du chauffeur" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone chauffeur</label>
                <input value={newVehiclePhone} onChange={(e) => setNewVehiclePhone(e.target.value)} placeholder="+261 ..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">ID boîtier GPS (optionnel)</label>
                <input value={newVehicleGps} onChange={(e) => setNewVehicleGps(e.target.value)} placeholder="GPS-TC-..." className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos du véhicule (illimité, facultatif)"
                  existingPhotos={modalExistingPhotos}
                  pendingPhotos={modalPendingPhotos}
                  removedExistingIds={modalRemovedPhotoIds}
                  loading={loadingModalPhotos}
                  onAddPending={(items) => setModalPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setModalPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={(photoId) =>
                    setModalRemovedPhotoIds((prev) =>
                      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
                    )
                  }
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowVehicleModal(false);
                  setEditingVehicle(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingWithPhotos}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {savingWithPhotos
                  ? 'Enregistrement...'
                  : editingVehicle
                  ? 'Valider les modifications'
                  : 'Ajouter le véhicule'}
              </button>
            </div>
          </form>
        </div>
      )}

      {labelParcel && <ParcelLabelModal parcel={labelParcel} onClose={() => setLabelParcel(null)} />}

      {/* Add / Edit Tariff Pop-up Modal */}
      {showTariffModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const originAg = agencies.find((a) => a.id === tfOrigin);
              const destAg = agencies.find((a) => a.id === tfDest);
              const autoLabel =
                tfLabel.trim() || `${originAg?.city || tfOrigin} -> ${destAg?.city || tfDest}`;
              const id = editingTariff
                ? editingTariff.id
                : `TAR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

              void saveTariff({
                id,
                originAgencyId: tfOrigin,
                destinationAgencyId: tfDest,
                label: autoLabel,
                basePriceMGA: tfBase,
                pricePerKgMGA: tfPerKg,
                pricePerVolumeM3MGA: tfPerVol,
                expressMultiplier: tfExpressMult,
                fragileSurchargeMGA: tfFragile,
                insuranceRatePercent: tfInsurance,
                promoDiscountPercent: tfPromo,
                estimatedHours: tfHours,
                isActive: tfActive,
              }).then(() => {
                setShowTariffModal(false);
                setEditingTariff(null);
                notify(editingTariff ? `Grille « ${autoLabel} » modifiée.` : `Nouvelle grille « ${autoLabel} » ajoutée.`);
                void loadAllData();
              });
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingTariff ? `Modifier la grille tarifaire` : 'Ajouter une nouvelle grille de prix'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowTariffModal(false);
                  setEditingTariff(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className={agencies.length <= 4 ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence de départ</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence de départ"
                  value={tfOrigin}
                  onChange={setTfOrigin}
                  options={agencies.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
              <div className={agencies.length <= 4 ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence de destination</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence de destination"
                  value={tfDest}
                  onChange={setTfDest}
                  options={agencies.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Libellé de la grille (ex. Antananarivo → Mananara Spécial Fret)</label>
                <input
                  value={tfLabel}
                  onChange={(e) => setTfLabel(e.target.value)}
                  placeholder="Laisser vide pour générer automatiquement"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Prix de base (MGA)</label>
                <input type="number" min={0} required value={tfBase} onChange={(e) => setTfBase(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Prix par kg (MGA)</label>
                <input type="number" min={0} required value={tfPerKg} onChange={(e) => setTfPerKg(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tarif volume / m³ (MGA)</label>
                <input type="number" min={0} value={tfPerVol} onChange={(e) => setTfPerVol(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Surcharge fragile (MGA)</label>
                <input type="number" min={0} value={tfFragile} onChange={(e) => setTfFragile(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Multiplicateur Express</label>
                <input type="number" min={1} step={0.05} value={tfExpressMult} onChange={(e) => setTfExpressMult(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Taux assurance (%)</label>
                <input type="number" min={0} step={0.1} value={tfInsurance} onChange={(e) => setTfInsurance(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remise promo (%)</label>
                <input type="number" min={0} max={90} value={tfPromo} onChange={(e) => setTfPromo(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Délai estimé (heures)</label>
                <input type="number" min={1} value={tfHours} onChange={(e) => setTfHours(Number(e.target.value))} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input type="checkbox" checked={tfActive} onChange={(e) => setTfActive(e.target.checked)} className="w-4 h-4 accent-emerald-700" />
                Afficher cette grille publiquement dans la page Prix d&apos;envoi
              </label>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowTariffModal(false);
                  setEditingTariff(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px]">
                <Check className="w-4 h-4" />
                {editingTariff ? 'Valider les modifications' : 'Valider et ajouter'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Customer Pop-up Modal */}
      {showCustomerModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingWithPhotos(true);
              try {
                const id = editingCustomer
                  ? editingCustomer.id
                  : `CLI-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
                await saveCustomer(
                  {
                    id,
                    fullName: custName.trim(),
                    phone: custPhone.trim(),
                    email: custEmail.trim(),
                    address: custAddress.trim(),
                    notes: custNotes.trim(),
                    totalParcels: editingCustomer?.totalParcels ?? 0,
                    isBlocked: custBlocked,
                    blockReason: custBlocked ? custBlockReason.trim() : '',
                  },
                  !editingCustomer
                );
                await syncModalPhotosIfNeeded('customers', id);
                setShowCustomerModal(false);
                setEditingCustomer(null);
                resetModalPhotos();
                notify(editingCustomer ? 'Fiche client mise à jour.' : 'Nouveau client ajouté.');
                await loadAllData();
              } finally {
                setSavingWithPhotos(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingCustomer ? `Modifier client : ${editingCustomer.fullName}` : 'Ajouter un client'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCustomerModal(false);
                  setEditingCustomer(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet</label>
                <input required value={custName} onChange={(e) => setCustName(e.target.value)} placeholder="Nom et prénoms" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone</label>
                <input required value={custPhone} onChange={(e) => setCustPhone(e.target.value)} placeholder="+261 34 ..." className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email (optionnel)</label>
                <input type="email" value={custEmail} onChange={(e) => setCustEmail(e.target.value)} placeholder="client@exemple.mg" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Adresse / Ville</label>
                <input value={custAddress} onChange={(e) => setCustAddress(e.target.value)} placeholder="Quartier, Ville" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes internes</label>
                <input value={custNotes} onChange={(e) => setCustNotes(e.target.value)} placeholder="Préférences, historique, remarques..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input type="checkbox" checked={custBlocked} onChange={(e) => setCustBlocked(e.target.checked)} className="w-4 h-4 accent-rose-700" />
                Bloquer ce client (fraude / impayé)
              </label>
              {custBlocked && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Motif du blocage</label>
                  <input value={custBlockReason} onChange={(e) => setCustBlockReason(e.target.value)} placeholder="Ex. Impayé récurrent..." className="w-full px-3 py-2 border border-rose-300 rounded-xl min-h-[40px]" />
                </div>
              )}
              <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos du client / pièces (illimité, facultatif)"
                  existingPhotos={modalExistingPhotos}
                  pendingPhotos={modalPendingPhotos}
                  removedExistingIds={modalRemovedPhotoIds}
                  loading={loadingModalPhotos}
                  onAddPending={(items) => setModalPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setModalPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={(photoId) =>
                    setModalRemovedPhotoIds((prev) =>
                      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
                    )
                  }
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowCustomerModal(false);
                  setEditingCustomer(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingWithPhotos}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {savingWithPhotos ? 'Enregistrement...' : editingCustomer ? 'Enregistrer' : 'Ajouter le client'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Agent & User Pop-up Modal */}
      {showAgentModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingWithPhotos(true);
              try {
                const agObj = agencies.find((a) => a.id === agAgencyId);
                if (editingAgent) {
                  const res = await updateUserProfileAdmin(
                    editingAgent.uid,
                    {
                      displayName: agDisplayName.trim(),
                      email: agEmail.trim(),
                      phone: agPhone.trim(),
                      role: agRole,
                      permissions: agPermissions,
                      agencyId: agObj?.id || '',
                      agencyName: agObj?.name || '',
                      status: agStatus,
                      pinCode: agPinCode.trim(),
                      badgeNumber: agBadgeNumber.trim(),
                      jobTitle: agJobTitle.trim(),
                      address: agAddress.trim(),
                      notes: agNotes.trim(),
                    },
                    { password: agPassword }
                  );
                  await syncModalPhotosIfNeeded('users', res.uid);
                  setShowAgentModal(false);
                  setEditingAgent(null);
                  resetModalPhotos();
                  if (res.authStatus === 'email_provider_disabled') {
                    notify(
                      `Profil de ${agDisplayName} mis à jour (Gmail prêt). Activez « E-mail/Mot de passe » dans Firebase Console → Authentication pour la connexion par mot de passe.`,
                      'warning'
                    );
                  } else if (res.authStatus === 'email_already_in_use') {
                    notify(
                      `Profil de ${agDisplayName} mis à jour (cet e-mail possède déjà un compte de connexion existant).`,
                      'warning'
                    );
                  } else if (res.authStatus === 'weak_password') {
                    notify('Le mot de passe doit contenir au moins 6 caractères.', 'warning');
                  } else {
                    notify(`Informations et responsabilités de ${agDisplayName} mises à jour.`);
                  }
                  await loadAllData();
                } else {
                  const res = await createUserProfileAdmin(
                    {
                      displayName: agDisplayName.trim(),
                      email: agEmail.trim(),
                      phone: agPhone.trim(),
                      role: agRole,
                      permissions: agPermissions,
                      agencyId: agObj?.id || '',
                      agencyName: agObj?.name || '',
                      status: agStatus,
                      pinCode: agPinCode.trim(),
                      badgeNumber: agBadgeNumber.trim(),
                      jobTitle: agJobTitle.trim(),
                      address: agAddress.trim(),
                      notes: agNotes.trim(),
                    },
                    { password: agPassword }
                  );
                  await syncModalPhotosIfNeeded('users', res.uid);
                  setShowAgentModal(false);
                  resetModalPhotos();
                  if (res.authStatus === 'email_provider_disabled') {
                    notify(
                      `Agent ${agDisplayName} créé (accès Gmail prêt). Pour activer la connexion par mot de passe, activez « E-mail/Mot de passe » dans Firebase Console → Authentication.`,
                      'warning'
                    );
                  } else if (res.authStatus === 'email_already_in_use') {
                    notify(
                      `Agent ${agDisplayName} créé avec son e-mail existant (Gmail ou ancien mot de passe conservé).`,
                      'warning'
                    );
                  } else if (res.authStatus === 'weak_password') {
                    notify('Agent créé mais mot de passe trop court (minimum 6 caractères requis).', 'warning');
                  } else if (res.authStatus === 'created') {
                    notify(`Agent ${agDisplayName} créé avec accès formulaire (e-mail / nom + mot de passe) et Gmail.`);
                  } else {
                    notify(`Agent / membre ${agDisplayName} ajouté.`);
                  }
                  await loadAllData();
                }
              } finally {
                setSavingWithPhotos(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingAgent ? `Modifier membre : ${editingAgent.displayName}` : 'Ajouter un agent / membre'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowAgentModal(false);
                  setEditingAgent(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet (identifiant de connexion)</label>
                <input required value={agDisplayName} onChange={(e) => setAgDisplayName(e.target.value)} placeholder="Nom complet" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email (identifiant formulaire &amp; Gmail)</label>
                <input type="email" required value={agEmail} onChange={(e) => setAgEmail(e.target.value)} placeholder="agent@tanacolis.mg" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              {(!editingAgent || editingAgent.uid.startsWith('USR-')) && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mot de passe de connexion (accès formulaire · min. 6 caractères)
                  </label>
                  <div className="relative">
                    <input
                      type={agShowPassword ? 'text' : 'password'}
                      minLength={6}
                      value={agPassword}
                      onChange={(e) => setAgPassword(e.target.value)}
                      placeholder={
                        editingAgent
                          ? 'Définir un mot de passe pour activer la connexion par formulaire...'
                          : 'Laisser vide si connexion uniquement par Gmail, sinon min. 6 caractères'
                      }
                      className="w-full pl-3 pr-10 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    />
                    <button
                      type="button"
                      onClick={() => setAgShowPassword((v) => !v)}
                      aria-label={agShowPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
                    >
                      {agShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone</label>
                <input value={agPhone} onChange={(e) => setAgPhone(e.target.value)} placeholder="+261 34 ..." className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Matricule / Badge</label>
                <input value={agBadgeNumber} onChange={(e) => setAgBadgeNumber(e.target.value)} placeholder="Ex. AGT-TC-04" className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">Rôle principal</label>
                  {editingAgent && (
                    <button
                      type="button"
                      onClick={() => setAgPermissions(getRoleDefaultPermissions(agRole, catalogOptions))}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      Appliquer les droits du rôle
                    </button>
                  )}
                </div>
                <AdaptiveChoiceField
                  ariaLabel="Rôle du membre"
                  value={agRole}
                  onChange={(val) => {
                    const nextRole = val as UserRole;
                    setAgRole(nextRole);
                    if (!editingAgent) {
                      setAgPermissions(getRoleDefaultPermissions(nextRole, catalogOptions));
                    }
                  }}
                  options={roleOptions.map((o) => ({ value: o.value, label: o.label }))}
                />
              </div>
              <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Responsabilités attribuées ({agPermissions.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    L&apos;agent accèdera uniquement aux espaces cochés
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {(Object.entries(PERMISSION_LABELS) as Array<[Permission, string]>).map(([perm, label]) => {
                    const checked = agPermissions.includes(perm);
                    return (
                      <label
                        key={perm}
                        className="flex items-center gap-2 text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer hover:border-emerald-400"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(evt) => {
                            const nextChecked = evt.target.checked;
                            setAgPermissions((prev) =>
                              nextChecked
                                ? prev.includes(perm)
                                  ? prev
                                  : [...prev, perm]
                                : prev.filter((p) => p !== perm)
                            );
                          }}
                          className="w-3.5 h-3.5 accent-emerald-700 shrink-0"
                        />
                        <span className="truncate">{label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className={agencies.length <= 3 ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence rattachée</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence rattachée"
                  value={agAgencyId}
                  onChange={setAgAgencyId}
                  options={[
                    { value: '', label: 'Aucune' },
                    ...agencies.map((a) => ({ value: a.id, label: a.name })),
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Poste / Fonction</label>
                <input value={agJobTitle} onChange={(e) => setAgJobTitle(e.target.value)} placeholder="Ex. Agent guichet, Chauffeur" className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Code PIN validation</label>
                <input value={agPinCode} onChange={(e) => setAgPinCode(e.target.value)} placeholder="4 à 8 chiffres" maxLength={12} className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Statut du compte</label>
                <AdaptiveChoiceField
                  ariaLabel="Statut du compte"
                  value={agStatus}
                  onChange={(val) => setAgStatus(val as UserProfile['status'])}
                  options={[
                    { value: 'active', label: 'Activé (opérationnel)' },
                    { value: 'inactive', label: 'Désactivé' },
                    { value: 'blocked', label: 'Bloqué (sécurité)' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Adresse / Secteur</label>
                <input value={agAddress} onChange={(e) => setAgAddress(e.target.value)} placeholder="Quartier, ville..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes RH / remarques supplémentaires</label>
                <input value={agNotes} onChange={(e) => setAgNotes(e.target.value)} placeholder="Permis, horaires, affectation véhicule..." className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]" />
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos du membre / agent (illimité, facultatif)"
                  existingPhotos={modalExistingPhotos}
                  pendingPhotos={modalPendingPhotos}
                  removedExistingIds={modalRemovedPhotoIds}
                  loading={loadingModalPhotos}
                  onAddPending={(items) => setModalPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setModalPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={(photoId) =>
                    setModalRemovedPhotoIds((prev) =>
                      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
                    )
                  }
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowAgentModal(false);
                  setEditingAgent(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingWithPhotos}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {savingWithPhotos
                  ? 'Enregistrement...'
                  : editingAgent
                  ? 'Valider les modifications'
                  : 'Créer le membre'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Agency Pop-up Modal */}
      {showAgencyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingWithPhotos(true);
              try {
                const baseSlug = agencyCity
                  .trim()
                  .toLowerCase()
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .replace(/[^a-z0-9]+/g, '_')
                  .replace(/^_+|_+$/g, '') || 'agence';
                const newId = agencies.some((a) => a.id === baseSlug)
                  ? `${baseSlug}_${Date.now().toString(36)}`
                  : baseSlug;
                const targetId = editingAgency ? editingAgency.id : newId;

                await saveAgency(
                  {
                    id: targetId,
                    code: agencyCode.trim().toUpperCase(),
                    name: agencyName.trim(),
                    city: agencyCity.trim(),
                    corridorOrder: Math.min(20, Math.max(1, Math.round(Number(agencyOrder) || 1))),
                    address: agencyAddress.trim(),
                    phone: agencyPhone.trim(),
                    openingHours: agencyHours.trim() || '07h00 – 17h30',
                    openDays: agencyDays.trim() || 'Lun – Sam',
                    managerName: agencyManagerName.trim(),
                    isActive: agencyBlocked ? false : agencyActive,
                    isBlocked: agencyBlocked,
                    blockReason: agencyBlocked ? agencyBlockReason.trim() : '',
                  },
                  !editingAgency
                );
                await syncModalPhotosIfNeeded('agencies', targetId);
                setShowAgencyModal(false);
                setEditingAgency(null);
                resetModalPhotos();
                notify(editingAgency ? `Agence ${agencyCity} mise à jour.` : `Agence ${agencyCity} ajoutée.`);
                await loadAllData();
              } finally {
                setSavingWithPhotos(false);
              }
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingAgency ? `Modifier l'agence : ${editingAgency.name}` : 'Ajouter une agence / point de passage'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowAgencyModal(false);
                  setEditingAgency(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Code agence</label>
                <input
                  required
                  minLength={2}
                  maxLength={16}
                  value={agencyCode}
                  onChange={(e) => setAgencyCode(e.target.value.toUpperCase())}
                  placeholder="Ex. FNR"
                  className="w-full px-3 py-2 font-mono uppercase border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Ville (ordre alphabétique OpenStreetMap)</label>
                <MadagascarCitySelect
                  ariaLabel="Ville de l'agence"
                  value={agencyCity}
                  onChange={setAgencyCity}
                  placeholder="Sélectionner la ville de l'agence..."
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet de l&apos;agence</label>
                <input
                  required
                  minLength={2}
                  value={agencyName}
                  onChange={(e) => setAgencyName(e.target.value)}
                  placeholder="Ex. Fénérive-Est — Relais Est"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ordre sur l&apos;axe (1 à 20)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={agencyOrder}
                  onChange={(e) => setAgencyOrder(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Téléphone agence</label>
                <input
                  value={agencyPhone}
                  onChange={(e) => setAgencyPhone(e.target.value)}
                  placeholder="+261 34 ..."
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Adresse complète</label>
                <input
                  value={agencyAddress}
                  onChange={(e) => setAgencyAddress(e.target.value)}
                  placeholder="Quartier, rue, repère..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Horaires d&apos;ouverture</label>
                <input
                  value={agencyHours}
                  onChange={(e) => setAgencyHours(e.target.value)}
                  placeholder="07h00 – 17h30"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Jours d&apos;ouverture</label>
                <input
                  value={agencyDays}
                  onChange={(e) => setAgencyDays(e.target.value)}
                  placeholder="Lun – Sam"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Responsable d&apos;agence</label>
                <input
                  list="agency-managers-list"
                  value={agencyManagerName}
                  onChange={(e) => setAgencyManagerName(e.target.value)}
                  placeholder="Nom du responsable"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
                <datalist id="agency-managers-list">
                  {users
                    .filter((u) => ['super_admin', 'admin', 'agency_manager', 'agent'].includes(u.role))
                    .map((u) => (
                      <option key={u.uid} value={u.displayName} />
                    ))}
                </datalist>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={!agencyBlocked && agencyActive}
                  disabled={agencyBlocked}
                  onChange={(e) => setAgencyActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                Agence active / ouverte aux expéditions
              </label>
              <label className="flex items-center gap-2 text-xs text-rose-700 font-medium pt-1">
                <input
                  type="checkbox"
                  checked={agencyBlocked}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setAgencyBlocked(checked);
                    if (checked) setAgencyActive(false);
                  }}
                  className="w-4 h-4 accent-rose-700"
                />
                Bloquer cette agence (suspension)
              </label>
              {agencyBlocked && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Motif du blocage</label>
                  <input
                    value={agencyBlockReason}
                    onChange={(e) => setAgencyBlockReason(e.target.value)}
                    placeholder="Ex. Fermeture temporaire, route coupée, réorganisation..."
                    className="w-full px-3 py-2 border border-rose-300 rounded-xl min-h-[40px]"
                  />
                </div>
              )}
              <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos de l'agence (illimité, facultatif)"
                  existingPhotos={modalExistingPhotos}
                  pendingPhotos={modalPendingPhotos}
                  removedExistingIds={modalRemovedPhotoIds}
                  loading={loadingModalPhotos}
                  onAddPending={(items) => setModalPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setModalPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={(photoId) =>
                    setModalRemovedPhotoIds((prev) =>
                      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
                    )
                  }
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowAgencyModal(false);
                  setEditingAgency(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingWithPhotos}
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {savingWithPhotos
                  ? 'Enregistrement...'
                  : editingAgency
                  ? 'Valider les modifications'
                  : "Créer l'agence"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Checkpoint Pop-up Modal */}
      {showCheckpointModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const id = editingCheckpoint
                ? editingCheckpoint.id
                : `CP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
              await saveCheckpoint(
                {
                  id,
                  name: cpName.trim(),
                  city: cpCity.trim(),
                  subtitle: cpSubtitle.trim(),
                  order: Math.min(50, Math.max(1, Math.round(Number(cpOrder) || 1))),
                  ...(cpAgencyId ? { agencyId: cpAgencyId } : {}),
                  isActive: cpActive,
                },
                !editingCheckpoint
              );
              setShowCheckpointModal(false);
              setEditingCheckpoint(null);
              notify(editingCheckpoint ? `Point « ${cpName} » mis à jour.` : `Point de contrôle « ${cpName} » ajouté.`);
              await loadAllData();
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                {editingCheckpoint ? `Modifier point : ${editingCheckpoint.name}` : 'Nouveau point de contrôle'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCheckpointModal(false);
                  setEditingCheckpoint(null);
                }}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom du point de contrôle</label>
                <input
                  required
                  minLength={2}
                  value={cpName}
                  onChange={(e) => setCpName(e.target.value)}
                  placeholder="Ex. Soanierana-Ivongo — Embarcadère"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Ville / Localité (ordre alphabétique OpenStreetMap)</label>
                <MadagascarCitySelect
                  ariaLabel="Ville ou localité du point de contrôle"
                  value={cpCity}
                  onChange={setCpCity}
                  placeholder="Sélectionner la ville du point de contrôle..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ordre d&apos;affichage (1 à 50)</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  required
                  value={cpOrder}
                  onChange={(e) => setCpOrder(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Sous-titre / repère kilométrique (optionnel)</label>
                <input
                  value={cpSubtitle}
                  onChange={(e) => setCpSubtitle(e.target.value)}
                  placeholder="Ex. Hub Port, Départ Express, Contrôle Douane..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Agence associée (optionnel)</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence associée au point de contrôle"
                  value={cpAgencyId}
                  onChange={setCpAgencyId}
                  options={[
                    { value: '', label: 'Point de passage indépendant' },
                    ...agencies.map((a) => ({ value: a.id, label: a.name })),
                  ]}
                />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={cpActive}
                  onChange={(e) => setCpActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                Afficher sur la carte du suivi client
              </label>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowCheckpointModal(false);
                  setEditingCheckpoint(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {editingCheckpoint ? 'Enregistrer' : 'Ajouter le point'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin Full Data Purge Confirmation Modal */}
      {showPurgeConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-50 text-rose-700 rounded-xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Vider les données affichées sur le site ?</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Cette action supprime uniquement les données affichées sur le site (colis, agences, véhicules, clients, tarifs, points de contrôle, litiges et journaux d&apos;activité).
                </p>
                <div className="mt-2.5 p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 leading-relaxed">
                  <span className="font-semibold">Protection Firebase active :</span> la copie enregistrée dans le second stockage protégé (<span className="font-mono">vaultArchive</span>) reste intacte et ne peut jamais être supprimée.
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={purgingData}
                onClick={() => setShowPurgeConfirm(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-xl min-h-[40px]"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={purgingData}
                onClick={async () => {
                  setPurgingData(true);
                  try {
                    const deleted = await purgeAllOperationalData(firebaseUser.uid);
                    setShowPurgeConfirm(false);
                    setSelectedParcel(null);
                    await loadAllData();
                    notify(
                      `Affichage du site vidé (${deleted} éléments supprimés). Copie protégée conservée dans le coffre-fort.`,
                      'info'
                    );
                  } finally {
                    setPurgingData(false);
                  }
                }}
                className="px-4 py-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                {purgingData ? 'Suppression en cours...' : 'Vider l’affichage du site'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Read-Only Protected Vault Viewer Modal */}
      {showVaultModal && effectiveRole === 'super_admin' && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-emerald-50 text-emerald-700 rounded-xl shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    Coffre-fort protégé Firebase (lecture seule)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Double sauvegarde immuable · Aucune suppression ou modification possible
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVaultModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <label className="text-xs font-medium text-slate-700">Filtrer :</label>
                <AdaptiveChoiceField
                  compact
                  ariaLabel="Filtrer le coffre-fort"
                  value={vaultFilter}
                  onChange={(val) => setVaultFilter(val as 'all' | VaultEntityType)}
                  selectClassName="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl min-h-[36px]"
                  options={[
                    { value: 'all', label: `Tous les types (${vaultRecords.length})` },
                    { value: 'parcel', label: 'Colis' },
                    { value: 'parcel_event', label: 'Mouvements / Scans' },
                    { value: 'photo_batch', label: 'Photos enregistrées' },
                    { value: 'customer', label: 'Clients' },
                    { value: 'agency', label: 'Agences' },
                    { value: 'vehicle', label: 'Véhicules' },
                    { value: 'checkpoint', label: 'Points de contrôle' },
                    { value: 'tariff', label: 'Tarifs' },
                    { value: 'user', label: 'Agents & Membres' },
                    { value: 'catalog_option', label: 'Modes & Rôles personnalisés' },
                    { value: 'portal_access', label: 'Liens portails' },
                    { value: 'dispute', label: 'Litiges' },
                  ]}
                />
              </div>
              <button
                type="button"
                onClick={() => void loadVaultRecords()}
                disabled={loadingVault}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-xl hover:bg-slate-100 min-h-[36px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingVault ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-2.5">
              {loadingVault && vaultRecords.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Chargement du stockage protégé...
                </div>
              ) : (
                (() => {
                  const filtered = vaultRecords.filter((r) =>
                    vaultFilter === 'all' ? true : r.entityType === vaultFilter
                  );
                  if (filtered.length === 0) {
                    return (
                      <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                        Aucun enregistrement dans cette catégorie pour le moment.
                      </div>
                    );
                  }
                  return filtered.map((rec) => {
                    const isExpanded = vaultExpandedId === rec.id;
                    const recPhotos = vaultPhotosByRecord[rec.id] || [];
                    const timestampLabel =
                      typeof rec.payload?.copieDateHeure === 'string' && rec.payload.copieDateHeure
                        ? rec.payload.copieDateHeure
                        : formatDateTimeWithSeconds(rec.recordedAt);
                    const opBadgeClass =
                      rec.operation === 'update'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : rec.operation === 'create'
                        ? 'bg-slate-100 text-slate-700 border border-slate-200'
                        : 'bg-blue-50 text-blue-800 border border-blue-200';
                    const opLabel =
                      rec.operation === 'update'
                        ? 'Copie modifiée'
                        : rec.operation === 'create'
                        ? 'Création'
                        : 'Instantané';
                    return (
                      <div
                        key={rec.id}
                        className="border border-slate-200 rounded-xl bg-white overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleVaultRecordDetails(rec)}
                          className="w-full px-4 py-3 text-left flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 transition-colors"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md uppercase">
                                {rec.entityType}
                              </span>
                              <span className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${opBadgeClass}`}>
                                {opLabel}
                              </span>
                              <span className="text-xs font-mono font-semibold text-slate-900">
                                {rec.entityId}
                              </span>
                            </div>
                            <div className="text-xs text-slate-700 truncate">
                              {rec.summary || 'Copie archivée'}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums">
                              {timestampLabel}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {rec.actorName || rec.actorUid}
                            </div>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50 space-y-3">
                            {rec.entityType === 'photo_batch' && (
                              <div className="space-y-2">
                                <div className="text-xs font-semibold text-slate-800">
                                  Photos sauvegardées ({recPhotos.length})
                                </div>
                                {loadingVaultPhotosId === rec.id ? (
                                  <div className="text-xs text-slate-500">Chargement des photos...</div>
                                ) : recPhotos.length > 0 ? (
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {recPhotos.map((ph) => (
                                      <a
                                        key={ph.id}
                                        href={ph.dataUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="block border border-slate-200 rounded-lg overflow-hidden bg-white"
                                      >
                                        <img
                                          src={ph.dataUrl}
                                          alt={ph.fileName || 'Photo archivée'}
                                          className="w-full h-24 object-cover"
                                        />
                                        <div className="px-2 py-1 text-[10px] text-slate-600 truncate">
                                          {ph.fileName || ph.id}
                                        </div>
                                      </a>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-xs text-slate-500">Aucune photo trouvée.</div>
                                )}
                              </div>
                            )}
                            <div>
                              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                                Données brutes sauvegardées ({rec.id})
                              </div>
                              <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl text-[11px] font-mono overflow-x-auto max-h-56">
                                {JSON.stringify(rec.payload, null, 2)}
                              </pre>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()
              )}
            </div>

            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600 shrink-0">
              <span>Stockage protégé · Lecture seule (suppression bloquée)</span>
              <button
                type="button"
                onClick={() => setShowVaultModal(false)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl min-h-[38px]"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {printMovementsParcel && (
        <ParcelMovementsPrintModal
          trackingCode={printMovementsParcel.parcel.trackingCode}
          originLabel={printMovementsParcel.parcel.originAgencyName}
          destinationLabel={printMovementsParcel.parcel.destinationAgencyName}
          currentStatusLabel={PARCEL_STATUS_META[printMovementsParcel.parcel.status].label}
          weightKg={printMovementsParcel.parcel.weightKg}
          parcel={printMovementsParcel.parcel}
          movements={printMovementsParcel.events}
          onClose={() => setPrintMovementsParcel(null)}
        />
      )}
    </div>
  );
}
