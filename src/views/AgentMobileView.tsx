import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ClipboardList,
  Copy,
  FileText,
  KeyRound,
  MessageSquare,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Truck,
  Wallet,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { AdaptiveChoiceField } from '../components/AdaptiveChoiceField';
import { AgentExtensionsPanel } from '../components/AgentExtensionsPanel';
import { BatchManifestPanel } from '../components/BatchManifestPanel';
import { AuthChoicePanel } from '../components/LoginModal';
import { ParcelLabelModal } from '../components/ParcelLabelModal';
import { ParcelMovementsPrintModal } from '../components/ParcelMovementsPrintModal';
import { QrScannerModal } from '../components/QrScannerModal';
import { SignaturePad } from '../components/SignaturePad';
import {
  CUSTOM_TRANSIT_VALUE,
  TransitPointSelector,
  resolveSelectedTransitTarget,
} from '../components/TransitPointSelector';
import { useAuth } from '../contexts/AuthContext';
import { useNotification } from '../contexts/NotificationContext';
import {
  createFraudAlert,
  dispatchParcelWebhookNotification,
  fetchParcelPayments,
  parsePieceCode,
  recordParcelPayment,
  showLocalParcelNotification,
  updateParcelReturnStatus,
  updateParcelScannedPieces,
} from '../services/extensionsService';
import {
  subscribeAgencies,
  subscribeCheckpoints,
  subscribeParcelEvents,
  subscribePaymentAccounts,
  subscribeStaffParcels,
  subscribeVehicles,
} from '../services/realtimeService';
import {
  fetchAgencies,
  fetchCheckpoints,
  fetchParcelByCode,
  fetchParcelEvents,
  fetchParcels,
  fetchVehicles,
  getTodayDateKey,
  updateParcelCheckpoint,
} from '../services/logisticsService';
import {
  Agency,
  Checkpoint,
  PARCEL_STATUS_META,
  Parcel,
  ParcelEvent,
  ParcelPayment,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  ParcelStatus,
  PaymentAccount,
  PaymentMethod,
  PaymentStatus,
  ROLE_LABELS,
  ScanMethod,
  Vehicle,
  computeStorageFees,
  formatMGA,
  hasPermission,
  isStaffRole,
  resolveOptionLabel,
} from '../types/logistics';
import {
  buildParcelAlertMessage,
  buildSmsUrl,
  buildWhatsAppUrl,
} from '../utils/clientAlert';
import { compressImageFile } from '../utils/imageCompress';
import { navigateWithHistory, URL_SYNC_EVENT } from '../utils/historyNav';
import {
  clearFailedOfflineItem,
  enqueueOfflineCheckpointAction,
  isLikelyNetworkOfflineError,
  readOfflineCache,
  syncOfflineQueue,
  useOfflineQueueState,
  writeOfflineCache,
} from '../utils/offlineQueue';
import {
  buildParcelTransitRoute,
  resolveAgentNextAction,
  transitPlacesMatch,
} from '../utils/transitRoute';

import { MobilePaymentInfoCard, isDirectTransferMethod } from '../components/MobilePaymentInfoCard';

export function AgentMobileView() {
  const { firebaseUser, profile, effectiveRole, effectivePermissions, effectiveAgencyId, catalogOptions } = useAuth();
  const { pushNotification } = useNotification();
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [loading, setLoading] = useState(false);

  const [codeQuery, setCodeQuery] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [burstMode, setBurstMode] = useState(false);
  const [activeParcel, setActiveParcel] = useState<Parcel | null>(null);
  const [activeEvents, setActiveEvents] = useState<ParcelEvent[]>([]);
  const [activePayments, setActivePayments] = useState<ParcelPayment[]>([]);
  const [partialAmount, setPartialAmount] = useState('');
  const [partialMethod, setPartialMethod] = useState<PaymentMethod>('especes');
  const [partialRef, setPartialRef] = useState('');
  const [savingPartial, setSavingPartial] = useState(false);
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);
  const [savingReturn, setSavingReturn] = useState(false);
  const activeParcelCodeRef = useRef<string>('');
  activeParcelCodeRef.current = activeParcel?.trackingCode || '';
  const [scanMethod, setScanMethod] = useState<ScanMethod>('manual');
  const [labelParcel, setLabelParcel] = useState<Parcel | null>(null);
  const [printMovements, setPrintMovements] = useState<{
    parcel: Parcel;
    events: ParcelEvent[];
  } | null>(null);

  // Mode & Queue Filters & Offline Sync
  const [agentMode, setAgentMode] = useState<'single' | 'batch'>('single');
  const [queueFilter, setQueueFilter] = useState<'my_agency' | 'pickup' | 'all'>('my_agency');
  const { isOnline, pendingItems, pendingCount } = useOfflineQueueState();
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Action sheet state
  const [selectedTransitStopId, setSelectedTransitStopId] = useState('');
  const [customTransitText, setCustomTransitText] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [deliveryPhoto, setDeliveryPhoto] = useState('');
  const [signatureData, setSignatureData] = useState('');
  const [paymentUpdate, setPaymentUpdate] = useState<PaymentStatus | ''>('');
  const [pinInput, setPinInput] = useState('');
  const [pickupCodeInput, setPickupCodeInput] = useState('');
  const [bypassPickupCode, setBypassPickupCode] = useState(false);
  const [savingUpdate, setSavingUpdate] = useState(false);
  const [lastCompletedAlert, setLastCompletedAlert] = useState<{
    parcel: Parcel;
    status: ParcelStatus;
    checkpointCity: string;
    message: string;
    queuedOffline?: boolean;
  } | null>(null);

  const todayDateKey = useMemo(() => getTodayDateKey(), []);
  const staffAllowed =
    isStaffRole(effectiveRole, effectivePermissions) &&
    hasPermission(effectiveRole, 'agent_scan', catalogOptions, effectivePermissions);
  const canDeliverParcel = hasPermission(effectiveRole, 'deliver_parcel', catalogOptions, effectivePermissions);
  const canBypassPickupCode =
    hasPermission(effectiveRole, 'override_status', catalogOptions, effectivePermissions) ||
    effectiveRole === 'agency_manager' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'super_admin';

  const loadOperationalData = async () => {
    if (!firebaseUser || !staffAllowed) return;
    setLoading(true);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const cached = readOfflineCache();
        if (cached) {
          setAgencies(cached.agencies);
          setCheckpoints(cached.checkpoints);
          setVehicles(cached.vehicles);
          setParcels(cached.parcels);
        }
        return;
      }

      const [ag, cp, vh, px] = await Promise.all([
        fetchAgencies(),
        fetchCheckpoints().catch(() => [] as Checkpoint[]),
        fetchVehicles().catch(() => [] as Vehicle[]),
        fetchParcels(effectiveRole, firebaseUser.uid, effectivePermissions),
      ]);
      setAgencies(ag);
      setCheckpoints(cp);
      setVehicles(vh);
      setParcels(px);
      writeOfflineCache({ agencies: ag, checkpoints: cp, vehicles: vh, parcels: px });
    } catch (err) {
      console.error('Operational data load error:', err);
      const cached = readOfflineCache();
      if (cached) {
        setAgencies(cached.agencies);
        setCheckpoints(cached.checkpoints);
        setVehicles(cached.vehicles);
        setParcels(cached.parcels);
        pushNotification(
          'Réseau indisponible : données chargées depuis le cache hors-ligne.',
          'info'
        );
      } else {
        pushNotification(
          'Connexion lente ou temporairement indisponible : impossible de charger la liste des colis. Réessayez ou recherchez un code directement.',
          'warning',
          true
        );
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOperationalData();
  }, [firebaseUser?.uid, effectiveRole, staffAllowed]);

  // Real-time staff operational updates (queue, agencies, checkpoints, vehicles)
  const agentUid = firebaseUser?.uid || '';
  useEffect(() => {
    if (!agentUid || !staffAllowed) return;
    const unsubAg = subscribeAgencies(setAgencies);
    const unsubCp = subscribeCheckpoints(setCheckpoints);
    const unsubVh = subscribeVehicles(setVehicles);
    const unsubPay = subscribePaymentAccounts(setPaymentAccounts);
    const unsubPx = subscribeStaffParcels((liveParcels) => {
      setParcels(liveParcels);
      const openCode = activeParcelCodeRef.current;
      if (openCode) {
        const updated = liveParcels.find((p) => p.trackingCode === openCode);
        if (updated) {
          setActiveParcel(updated);
        }
      }
    });
    return () => {
      unsubAg();
      unsubCp();
      unsubVh();
      unsubPay();
      unsubPx();
    };
  }, [agentUid, staffAllowed]);

  // Real-time events for the currently inspected parcel
  const openParcelCode = activeParcel?.trackingCode || '';
  useEffect(() => {
    if (!agentUid || !staffAllowed || !openParcelCode) return;
    return subscribeParcelEvents(openParcelCode, setActiveEvents);
  }, [agentUid, staffAllowed, openParcelCode]);

  const handleManualOfflineSync = async () => {
    if (!isOnline) {
      pushNotification('Toujours hors-ligne. La synchronisation démarrera dès le retour du réseau.', 'warning');
      return;
    }
    setSyncingOffline(true);
    try {
      const res = await syncOfflineQueue();
      if (res.syncedCount > 0) {
        pushNotification(`${res.syncedCount} pointage(s) hors-ligne synchronisé(s) avec succès.`, 'success');
        await loadOperationalData();
      } else if (res.failedCount > 0) {
        pushNotification(
          `${res.failedCount} pointage(s) n'ont pas pu être synchronisés. Vérifiez les détails ci-dessous.`,
          'warning'
        );
      }
    } finally {
      setSyncingOffline(false);
    }
  };

  useEffect(() => {
    if (!isOnline || pendingCount === 0 || !firebaseUser || !staffAllowed) return;
    let active = true;
    void syncOfflineQueue().then((res) => {
      if (!active) return;
      if (res.syncedCount > 0) {
        pushNotification(
          `Réseau rétabli : ${res.syncedCount} pointage(s) hors-ligne synchronisé(s).`,
          'success'
        );
        void loadOperationalData();
      }
    });
    return () => {
      active = false;
    };
  }, [isOnline, pendingCount, firebaseUser, staffAllowed]);

  const currentAgency = useMemo(
    () => agencies.find((a) => a.id === effectiveAgencyId) || agencies[0],
    [agencies, effectiveAgencyId]
  );

  const isParcelInAgencyScope = (p: Parcel, agency?: Agency): boolean => {
    if (!agency) return true;
    const isClosed = p.status === 'livre' || p.status === 'annule';
    if (
      p.originAgencyId === agency.id &&
      (p.status === 'enregistre' || p.status === 'en_attente_depart')
    ) {
      return true;
    }
    if (!isClosed && (p.destinationAgencyId === agency.id || p.currentAgencyId === agency.id)) {
      return true;
    }
    if (
      !isClosed &&
      (transitPlacesMatch(p.currentAgencyName, agency.city) ||
        transitPlacesMatch(p.destinationAgencyName, agency.city))
    ) {
      return true;
    }
    return false;
  };

  const agencyQueueCounts = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived);
    const myAgency = active.filter((p) => isParcelInAgencyScope(p, currentAgency));
    const pickup = active.filter(
      (p) =>
        (p.status === 'arrive_agence' || p.status === 'en_livraison') &&
        (!currentAgency ||
          p.destinationAgencyId === currentAgency.id ||
          p.currentAgencyId === currentAgency.id ||
          transitPlacesMatch(p.destinationAgencyName, currentAgency.city) ||
          transitPlacesMatch(p.currentAgencyName, currentAgency.city))
    );
    return {
      myAgencyCount: myAgency.length,
      pickupCount: pickup.length,
      allCount: active.length,
    };
  }, [parcels, currentAgency]);

  const displayedQueueParcels = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived);
    if (queueFilter === 'my_agency') {
      return active.filter((p) => isParcelInAgencyScope(p, currentAgency));
    }
    if (queueFilter === 'pickup') {
      return active.filter(
        (p) =>
          (p.status === 'arrive_agence' || p.status === 'en_livraison') &&
          (!currentAgency ||
            p.destinationAgencyId === currentAgency.id ||
            p.currentAgencyId === currentAgency.id ||
            transitPlacesMatch(p.destinationAgencyName, currentAgency.city) ||
            transitPlacesMatch(p.currentAgencyName, currentAgency.city))
      );
    }
    return active;
  }, [parcels, queueFilter, currentAgency]);

  const todayCashSummary = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const scoped = parcels.filter((p) => {
      if (p.isArchived || p.status === 'annule') return false;
      const inAgency =
        !currentAgency ||
        p.originAgencyId === currentAgency.id ||
        p.destinationAgencyId === currentAgency.id ||
        p.currentAgencyId === currentAgency.id;
      if (!inAgency) return false;
      const ts = p.createdAt as { toDate?: () => Date } | undefined;
      const createdIso = ts?.toDate ? ts.toDate().toISOString().slice(0, 10) : '';
      return createdIso === todayPrefix || p.trackingCode.startsWith(todayDateKey);
    });

    let paidCount = 0;
    let paidMGA = 0;
    let toCollectCount = 0;
    let toCollectMGA = 0;
    for (const p of scoped) {
      if (p.paymentStatus === 'paye') {
        paidCount += 1;
        paidMGA += p.priceMGA || 0;
      } else {
        toCollectCount += 1;
        toCollectMGA += p.priceMGA || 0;
      }
    }
    return { paidCount, paidMGA, toCollectCount, toCollectMGA, totalCount: scoped.length };
  }, [parcels, currentAgency, todayDateKey]);

  const transitRoute = useMemo(() => {
    if (!activeParcel) return null;
    return buildParcelTransitRoute(activeParcel, agencies, checkpoints, activeEvents);
  }, [activeParcel, agencies, checkpoints, activeEvents]);

  useEffect(() => {
    if (!transitRoute) return;
    if (selectedTransitStopId === CUSTOM_TRANSIT_VALUE) return;
    const currentSelection = transitRoute.stops.find((s) => s.id === selectedTransitStopId);
    if (!currentSelection || currentSelection.isPassed) {
      setSelectedTransitStopId(transitRoute.defaultStop?.id || '');
    }
  }, [transitRoute, selectedTransitStopId]);

  const stats = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived);
    return {
      total: active.length,
      pending: active.filter((p) => p.status === 'enregistre' || p.status === 'en_attente_depart').length,
      inTransit: active.filter((p) =>
        ['en_transit', 'arrive_toamasina', 'en_route_mananara', 'arrive_agence', 'en_livraison'].includes(p.status)
      ).length,
      delivered: active.filter((p) => p.status === 'livre').length,
    };
  }, [parcels]);

  const handleLookup = async (
    rawCode: string,
    method: ScanMethod = 'manual',
    options?: { syncHistory?: boolean }
  ) => {
    const { baseCode, pieceNumber } = parsePieceCode(rawCode);
    const clean = baseCode.trim().toUpperCase();
    if (!clean) return;
    setScanMethod(method);
    let found = parcels.find((p) => p.trackingCode === clean) || null;
    if (!found && isOnline) {
      try {
        found = await fetchParcelByCode(clean);
      } catch {
        found = null;
      }
    }
    if (!found) {
      found = readOfflineCache()?.parcels.find((p) => p.trackingCode === clean) || null;
    }

    if (found) {
      if (pieceNumber && pieceNumber <= (found.parcelCount || 1)) {
        const currentPieces = found.scannedPieces || [];
        if (!currentPieces.includes(pieceNumber)) {
          const nextPieces = Array.from(new Set([...currentPieces, pieceNumber])).sort((a, b) => a - b);
          found = { ...found, scannedPieces: nextPieces };
          setParcels((prev) =>
            prev.map((p) => (p.trackingCode === found!.trackingCode ? { ...p, scannedPieces: nextPieces } : p))
          );
          if (isOnline) {
            void updateParcelScannedPieces(found.trackingCode, nextPieces).catch(() => {});
          }
          pushNotification(
            `Pièce ${pieceNumber}/${found.parcelCount || 1} pointée sur ${found.trackingCode}.`,
            'success'
          );
        }
      }
      setAgentMode('single');
      setActiveParcel(found);
      setActiveEvents([]);
      setActivePayments([]);
      setPartialAmount('');
      setPartialRef('');
      setPartialMethod(found.paymentMethod || 'especes');
      const initialRoute = buildParcelTransitRoute(found, agencies, checkpoints, []);
      setSelectedTransitStopId(initialRoute.defaultStop?.id || '');
      setCustomTransitText('');
      setSelectedVehicleId(found.assignedVehicleId || '');
      setPaymentUpdate(found.paymentStatus);
      setDeliveryPhoto('');
      setSignatureData('');
      setActionNote('');
      setPinInput('');
      setPickupCodeInput('');
      setBypassPickupCode(false);
      if (options?.syncHistory !== false) {
        navigateWithHistory({ params: { parcel: found.trackingCode } });
      }
      if (!pieceNumber) {
        pushNotification(`Colis ${found.trackingCode} prêt pour pointage.`, 'info');
      }
      if (isOnline) {
        void fetchParcelEvents(found.trackingCode)
          .then((evts) => {
            if (activeParcelCodeRef.current === found!.trackingCode) {
              setActiveEvents(evts);
            }
          })
          .catch(() => undefined);
        void fetchParcelPayments(found.trackingCode)
          .then((pays) => {
            if (activeParcelCodeRef.current === found!.trackingCode) {
              setActivePayments(pays);
            }
          })
          .catch(() => undefined);
      }
    } else {
      setActiveParcel(null);
      setActiveEvents([]);
      setActivePayments([]);
      pushNotification(`Colis introuvable : ${clean}`, 'warning');
    }
  };

  const handleTogglePiece = async (parcel: Parcel, pieceNum: number) => {
    const existing = parcel.scannedPieces || [];
    const next = existing.includes(pieceNum)
      ? existing.filter((n) => n !== pieceNum)
      : [...existing, pieceNum].sort((a, b) => a - b);
    const updated = { ...parcel, scannedPieces: next };
    setActiveParcel(updated);
    setParcels((prev) => prev.map((p) => (p.trackingCode === parcel.trackingCode ? updated : p)));
    if (isOnline) {
      try {
        await updateParcelScannedPieces(parcel.trackingCode, next);
      } catch {
        pushNotification('Impossible de sauvegarder la pièce pointée.', 'warning');
      }
    }
  };

  const handleRecordPartialPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !activeParcel) return;
    const amount = Math.round(Number(partialAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      pushNotification('Saisissez un montant valide en Ariary.', 'warning');
      return;
    }
    setSavingPartial(true);
    try {
      const result = await recordParcelPayment(activeParcel, {
        amountMGA: amount,
        method: partialMethod,
        reference: partialRef,
        actorUid: firebaseUser.uid,
        actorName: profile?.displayName || firebaseUser.displayName || 'Agent',
      });
      const updated: Parcel = {
        ...activeParcel,
        paidAmountMGA: result.paidAmountMGA,
        remainingAmountMGA: result.remainingAmountMGA,
        paymentStatus: result.paymentStatus,
        paymentMethod: partialMethod,
        ...(partialRef.trim() ? { paymentReference: partialRef.trim() } : {}),
      };
      setActiveParcel(updated);
      setPaymentUpdate(result.paymentStatus);
      setParcels((prev) => prev.map((p) => (p.trackingCode === updated.trackingCode ? updated : p)));
      setPartialAmount('');
      setPartialRef('');
      const pays = await fetchParcelPayments(updated.trackingCode);
      setActivePayments(pays);
      pushNotification(`Encaissement de ${formatMGA(amount)} enregistré.`, 'success');
    } catch {
      pushNotification("Échec de l'enregistrement du paiement partiel.", 'warning');
    } finally {
      setSavingPartial(false);
    }
  };

  const handleReturnToSender = async (parcel: Parcel, nextStatus: NonNullable<Parcel['returnStatus']>) => {
    setSavingReturn(true);
    try {
      await updateParcelReturnStatus(
        parcel.trackingCode,
        nextStatus,
        nextStatus === 'demande'
          ? 'Retour expéditeur demandé suite à dépassement magasinage.'
          : 'Colis retourné à l’expéditeur.'
      );
      const updated = { ...parcel, returnStatus: nextStatus };
      setActiveParcel(updated);
      setParcels((prev) => prev.map((p) => (p.trackingCode === parcel.trackingCode ? updated : p)));
      pushNotification(
        nextStatus === 'demande' ? 'Retour expéditeur demandé.' : 'Colis marqué retourné.',
        'info'
      );
    } catch {
      pushNotification('Impossible de mettre à jour le statut de retour.', 'warning');
    } finally {
      setSavingReturn(false);
    }
  };

  useEffect(() => {
    const syncParcelFromUrl = () => {
      if (!firebaseUser || !staffAllowed) return;
      const params = new URLSearchParams(window.location.search);
      const code = (params.get('parcel') || '').trim().toUpperCase();
      if (!code) {
        setActiveParcel(null);
        setActiveEvents([]);
        return;
      }
      if (activeParcelCodeRef.current === code) return;
      void handleLookup(code, 'manual', { syncHistory: false });
    };

    syncParcelFromUrl();
    window.addEventListener('popstate', syncParcelFromUrl);
    window.addEventListener(URL_SYNC_EVENT, syncParcelFromUrl);
    return () => {
      window.removeEventListener('popstate', syncParcelFromUrl);
      window.removeEventListener(URL_SYNC_EVENT, syncParcelFromUrl);
    };
  }, [firebaseUser, staffAllowed, parcels.length]);

  const handleOpenMovementsPdf = async (parcel: Parcel) => {
    const evts = await fetchParcelEvents(parcel.trackingCode);
    setPrintMovements({ parcel, events: evts });
  };

  const resolvedTransit = useMemo(() => {
    if (!transitRoute) {
      return { target: null, blockedMatch: null, error: null };
    }
    return resolveSelectedTransitTarget(
      transitRoute.stops,
      selectedTransitStopId,
      customTransitText,
      currentAgency
        ? { id: currentAgency.id, name: currentAgency.name, city: currentAgency.city }
        : undefined
    );
  }, [transitRoute, selectedTransitStopId, customTransitText, currentAgency]);

  const dynamicNextStep = useMemo(() => {
    if (!activeParcel) return null;
    return resolveAgentNextAction(activeParcel, resolvedTransit.target);
  }, [activeParcel, resolvedTransit.target]);

  const handleStatusUpdate = async (targetStatus: ParcelStatus, fallbackNote?: string) => {
    if (!firebaseUser || !activeParcel) return;
    if (targetStatus === 'livre' && !canDeliverParcel) {
      pushNotification("Votre profil ne dispose pas de la responsabilité « Confirmer livraison finale ».", 'warning');
      return;
    }
    if (!currentAgency) {
      pushNotification('Aucune agence enregistrée. Demandez à l’administration d’ajouter au moins une agence.', 'warning');
      return;
    }
    if (resolvedTransit.error) {
      pushNotification(resolvedTransit.error, 'warning', true);
      return;
    }
    if (!resolvedTransit.target) {
      pushNotification('Sélectionnez ou saisissez un point de transit valide.', 'warning');
      return;
    }
    if (profile?.pinCode && targetStatus === 'livre' && pinInput !== profile.pinCode) {
      pushNotification('Code PIN agent incorrect ou manquant pour confirmer la livraison finale.', 'warning', true);
      return;
    }
    if (
      targetStatus === 'livre' &&
      activeParcel.pickupCode &&
      !bypassPickupCode &&
      pickupCodeInput.trim() !== activeParcel.pickupCode.trim()
    ) {
      pushNotification(
        'Code secret de retrait destinataire incorrect ou manquant. Demandez le code à 4 chiffres au client.',
        'warning',
        true
      );
      return;
    }

    setSavingUpdate(true);
    const veh = vehicles.find((v) => v.id === selectedVehicleId);
    const chosenPoint = resolvedTransit.target;
    const actorPayload = {
      uid: firebaseUser.uid,
      displayName: profile?.displayName || firebaseUser.displayName || 'Agent',
      role: effectiveRole,
      deviceInfo: profile?.lastDevice || 'Agent Mobile',
    };
    const updateOpts = {
      scanMethod,
      note: actionNote || fallbackNote || PARCEL_STATUS_META[targetStatus].label,
      vehicleId: veh?.id ?? activeParcel.assignedVehicleId,
      vehiclePlate: veh?.plateNumber ?? activeParcel.assignedVehiclePlate,
      deliveryPhotoDataUrl: deliveryPhoto || undefined,
      recipientSignatureDataUrl: signatureData || undefined,
      paymentStatus: paymentUpdate || undefined,
    };
    const updatedParcelSnapshot: Parcel = {
      ...activeParcel,
      status: targetStatus,
      currentAgencyId: chosenPoint.id,
      currentAgencyName: chosenPoint.name,
      paymentStatus: (paymentUpdate || activeParcel.paymentStatus) as PaymentStatus,
    };

    const queueLocally = () => {
      enqueueOfflineCheckpointAction({
        parcel: activeParcel,
        newStatus: targetStatus,
        agency: { id: chosenPoint.id, name: chosenPoint.name, city: chosenPoint.city },
        actor: actorPayload,
        options: updateOpts,
      });
      setParcels((prev) =>
        prev.map((p) => (p.trackingCode === activeParcel.trackingCode ? updatedParcelSnapshot : p))
      );
      setLastCompletedAlert({
        parcel: updatedParcelSnapshot,
        status: targetStatus,
        checkpointCity: chosenPoint.city,
        message: buildParcelAlertMessage({
          parcel: updatedParcelSnapshot,
          status: targetStatus,
          checkpointCity: chosenPoint.city,
        }),
        queuedOffline: true,
      });
      pushNotification(
        `Mode hors-ligne : pointage ${activeParcel.trackingCode} enregistré localement et prêt à synchroniser.`,
        'info'
      );
      setActiveParcel(null);
      setActiveEvents([]);
      setCodeQuery('');
      navigateWithHistory({ params: {}, replace: true });
    };

    try {
      if (!isOnline) {
        queueLocally();
        return;
      }

      await updateParcelCheckpoint(
        activeParcel,
        targetStatus,
        { id: chosenPoint.id, name: chosenPoint.name, city: chosenPoint.city },
        actorPayload,
        updateOpts
      );
      if (targetStatus === 'livre' && bypassPickupCode && activeParcel.pickupCode) {
        void createFraudAlert({
          type: 'pickup_code_bypass',
          severity: 'medium',
          targetCode: activeParcel.trackingCode,
          actorUid: firebaseUser.uid,
          actorName: actorPayload.displayName,
          description: `Livraison finale validée avec contournement du code secret de retrait sur ${activeParcel.trackingCode}.`,
        }).catch(() => {});
      }
      if (targetStatus === 'annule' && activeParcel.paymentStatus === 'paye') {
        void createFraudAlert({
          type: 'paid_parcel_cancelled',
          severity: 'high',
          targetCode: activeParcel.trackingCode,
          actorUid: firebaseUser.uid,
          actorName: actorPayload.displayName,
          description: `Colis déjà payé (${formatMGA(activeParcel.priceMGA)}) annulé par ${actorPayload.displayName}.`,
        }).catch(() => {});
      }
      void dispatchParcelWebhookNotification({
        trackingCode: activeParcel.trackingCode,
        recipientPhone: activeParcel.recipientPhone,
        statusLabel: `${PARCEL_STATUS_META[targetStatus].label} (${chosenPoint.city})`,
        channel: 'sms',
        pickupCode: targetStatus === 'arrive_agence' ? activeParcel.pickupCode : undefined,
      }).catch(() => {});
      showLocalParcelNotification(
        `Colis ${activeParcel.trackingCode}`,
        `${PARCEL_STATUS_META[targetStatus].shortLabel} — ${chosenPoint.city}`
      );
      setLastCompletedAlert({
        parcel: updatedParcelSnapshot,
        status: targetStatus,
        checkpointCity: chosenPoint.city,
        message: buildParcelAlertMessage({
          parcel: updatedParcelSnapshot,
          status: targetStatus,
          checkpointCity: chosenPoint.city,
        }),
        queuedOffline: false,
      });
      pushNotification(
        `Colis ${activeParcel.trackingCode} mis à jour (${chosenPoint.city}) : ${PARCEL_STATUS_META[targetStatus].shortLabel}`,
        'success'
      );
      setActiveParcel(null);
      setActiveEvents([]);
      setCodeQuery('');
      navigateWithHistory({ params: {}, replace: true });
      await loadOperationalData();
    } catch (err) {
      if (isLikelyNetworkOfflineError(err)) {
        queueLocally();
        return;
      }
      console.error('Checkpoint update error:', err);
      let detailHint = '';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message) as { path?: string; error?: string };
          if (parsed?.path) {
            detailHint = ` (${parsed.path}${parsed.error && parsed.error !== 'Missing or insufficient permissions.' ? ` — ${parsed.error}` : ''})`;
          }
        } catch {
          // ignore non-JSON error messages
        }
      }
      pushNotification(
        `Impossible de mettre à jour ce colis${detailHint} : vérifiez vos responsabilités ou contactez l’administration.`,
        'warning',
        true
      );
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleDeliveryPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressImageFile(file, 680, 0.7);
    setDeliveryPhoto(compressed);
  };

  if (!firebaseUser) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-5">
          <div className="flex justify-center">
            <QrCode className="w-10 h-10 text-emerald-700" />
          </div>
          <AuthChoicePanel
            title="TanaColis — Espace Agent"
            subtitle="Connectez-vous avec l’e-mail ou le nom de l’agent et le mot de passe fournis par l’administration, ou via votre compte Gmail."
          />
        </div>
      </div>
    );
  }

  if (!staffAllowed) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-amber-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Accès réservé au personnel d&apos;agence</h1>
          <p className="text-sm text-slate-600">
            Votre rôle actuel ({resolveOptionLabel(effectiveRole, ROLE_LABELS, catalogOptions, 'user_role')}) ne permet pas de scanner ou modifier des colis opérationnels.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8 space-y-5">
      {/* Agent Identity & Quick Metrics Header */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {resolveOptionLabel(effectiveRole, ROLE_LABELS, catalogOptions, 'user_role')} · Agence : {currentAgency?.city || 'Non assignée'}
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">
              Bonjour, {profile?.displayName || firebaseUser.displayName || 'Agent'}
            </h1>
          </div>
          <p className="text-xs text-slate-500">
            Pointage terrain uniquement · Création réservée à l&apos;administration
          </p>
        </div>

        {/* Mode Switcher + Offline Sync Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setAgentMode('single')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors min-h-[38px] ${
                agentMode === 'single'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              Pointage unitaire
            </button>
            <button
              type="button"
              onClick={() => setAgentMode('batch')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors min-h-[38px] ${
                agentMode === 'batch'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Chargement en lot (Manifeste)
            </button>
          </div>

          {(!isOnline || pendingCount > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold ${
                  isOnline ? 'bg-amber-50 text-amber-900 border border-amber-200' : 'bg-slate-900 text-white'
                }`}
              >
                <WifiOff className="w-3.5 h-3.5" />
                {isOnline
                  ? `${pendingCount} pointage(s) en attente de synchro`
                  : `Mode hors-ligne · ${pendingCount} en file locale`}
              </span>
              {isOnline && pendingCount > 0 && (
                <button
                  type="button"
                  disabled={syncingOffline}
                  onClick={() => void handleManualOfflineSync()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[34px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
                  Synchroniser maintenant
                </button>
              )}
            </div>
          )}
        </div>

        {pendingItems.some((item) => Boolean(item.lastError)) && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-2 text-xs text-rose-900">
            <div className="font-semibold">Actions locales en erreur lors de la synchronisation :</div>
            {pendingItems
              .filter((item) => Boolean(item.lastError))
              .map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-lg border border-rose-200">
                  <span className="truncate">
                    <span className="font-mono font-bold">{item.parcel.trackingCode}</span> — {item.lastError}
                  </span>
                  <button
                    type="button"
                    onClick={() => clearFailedOfflineItem(item.id)}
                    className="text-rose-700 font-semibold hover:underline shrink-0"
                  >
                    Ignorer
                  </button>
                </div>
              ))}
          </div>
        )}

        {agentMode === 'single' && (
          <>
            {/* Primary Mobile Scan Trigger + Search */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-5 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBurstMode(false);
                    setScannerOpen(true);
                  }}
                  className="flex-1 flex items-center justify-center gap-2.5 py-4 px-4 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white text-sm sm:text-base font-bold rounded-2xl transition-all min-h-[56px]"
                >
                  <QrCode className="w-5 h-5" />
                  SCANNER UN COLIS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBurstMode(true);
                    setScannerOpen(true);
                  }}
                  title="Mode scan rafale continu"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-4 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-2xl min-h-[56px] whitespace-nowrap"
                >
                  <Zap className="w-4 h-4" />
                  Rafale
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleLookup(codeQuery, 'manual');
                }}
                className="lg:col-span-7 flex gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={codeQuery}
                    onChange={(e) => setCodeQuery(e.target.value)}
                    placeholder={`Ou saisir le code (ex. ${todayDateKey}-0001)`}
                    className="w-full pl-11 pr-3 py-3 text-sm font-mono bg-slate-50 border border-slate-300 rounded-2xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white min-h-[56px]"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-3 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-2xl min-h-[56px] whitespace-nowrap shrink-0"
                >
                  Rechercher
                </button>
              </form>
            </div>

            {/* Daily KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">Colis actifs</div>
                <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">{stats.total}</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">En attente</div>
                <div className="text-2xl font-bold font-mono text-slate-900 tabular-nums mt-0.5">{stats.pending}</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">En transit</div>
                <div className="text-2xl font-bold font-mono text-amber-700 tabular-nums mt-0.5">{stats.inTransit}</div>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">Livrés</div>
                <div className="text-2xl font-bold font-mono text-emerald-700 tabular-nums mt-0.5">{stats.delivered}</div>
              </div>
            </div>

            {/* Compact Daily Agency Cash Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs">
              <div className="flex items-center gap-2 font-bold text-emerald-950">
                <Wallet className="w-4 h-4 text-emerald-700" />
                Ma caisse du jour ({currentAgency?.city || 'Réseau'}) · {todayCashSummary.totalCount} colis
              </div>
              <div className="flex flex-wrap items-center gap-4 tabular-nums">
                <span className="text-emerald-800 font-semibold">
                  Encaissé ({todayCashSummary.paidCount}) : {formatMGA(todayCashSummary.paidMGA)}
                </span>
                <span className="text-amber-800 font-semibold">
                  À percevoir ({todayCashSummary.toCollectCount}) : {formatMGA(todayCashSummary.toCollectMGA)}
                </span>
              </div>
            </div>
          </>
        )}
      </section>

      {/* 1-Click Client Alert Banner After Checkpoint Update */}
      {lastCompletedAlert && (
        <section className="bg-emerald-50 border-2 border-emerald-600 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-emerald-950">
                Pointage validé : {lastCompletedAlert.parcel.trackingCode} →{' '}
                {PARCEL_STATUS_META[lastCompletedAlert.status].shortLabel} ({lastCompletedAlert.checkpointCity})
              </div>
              <p className="text-xs text-emerald-900 mt-0.5">
                Prévenez le destinataire ou l&apos;expéditeur en un clic
                {lastCompletedAlert.queuedOffline ? ' (action enregistrée hors-ligne)' : ''}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLastCompletedAlert(null)}
              className="p-1.5 text-emerald-800 hover:bg-emerald-100 rounded-lg"
              aria-label="Fermer l'alerte client"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {buildWhatsAppUrl(lastCompletedAlert.parcel.recipientPhone, lastCompletedAlert.message) && (
              <a
                href={buildWhatsAppUrl(lastCompletedAlert.parcel.recipientPhone, lastCompletedAlert.message) || '#'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px]"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                WhatsApp Destinataire
              </a>
            )}
            {buildSmsUrl(lastCompletedAlert.parcel.recipientPhone, lastCompletedAlert.message) && (
              <a
                href={buildSmsUrl(lastCompletedAlert.parcel.recipientPhone, lastCompletedAlert.message) || '#'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-950 text-xs font-semibold rounded-xl min-h-[40px]"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                SMS Destinataire
              </a>
            )}
            {buildWhatsAppUrl(lastCompletedAlert.parcel.senderPhone, lastCompletedAlert.message) && (
              <a
                href={buildWhatsAppUrl(lastCompletedAlert.parcel.senderPhone, lastCompletedAlert.message) || '#'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-950 text-xs font-semibold rounded-xl min-h-[40px]"
              >
                WhatsApp Expéditeur
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(lastCompletedAlert.message);
                pushNotification('Message client copié dans le presse-papiers.', 'success');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-xl min-h-[40px]"
            >
              <Copy className="w-3.5 h-3.5" />
              Copier message
            </button>
          </div>
        </section>
      )}

      {agentMode === 'batch' ? (
        <BatchManifestPanel
          agencies={agencies}
          checkpoints={checkpoints}
          vehicles={vehicles}
          parcels={parcels}
          currentAgency={currentAgency}
          actor={{
            uid: firebaseUser.uid,
            displayName: profile?.displayName || firebaseUser.displayName || 'Agent',
            role: effectiveRole,
            deviceInfo: profile?.lastDevice || 'Agent Mobile',
          }}
          isOnline={isOnline}
          onNotify={(msg, tone = 'info') => pushNotification(msg, tone)}
          onCompleted={loadOperationalData}
        />
      ) : (
        <>
          {/* 10-Second Scan Action Sheet */}
          {activeParcel && (
            <section className="bg-white border-2 border-emerald-700 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-bold text-base text-slate-900">{activeParcel.trackingCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>Scan {scanMethod.toUpperCase()}</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-800 mt-1">
                    {activeParcel.originAgencyName} → {activeParcel.destinationAgencyName}
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    {activeParcel.contentDescription} · {activeParcel.weightKg} kg · Dest. {activeParcel.recipientName} ({activeParcel.recipientPhone})
                  </div>
                  <div className="text-xs font-medium text-slate-700 mt-1 tabular-nums">
                    Statut actuel : {PARCEL_STATUS_META[activeParcel.status].label} · Paiement : {PAYMENT_STATUS_LABELS[activeParcel.paymentStatus]} ({formatMGA(activeParcel.priceMGA)})
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start">
                  {(() => {
                    const quickMsg = buildParcelAlertMessage({
                      parcel: activeParcel,
                      status: activeParcel.status,
                      checkpointCity: currentAgency?.city || activeParcel.currentAgencyName || activeParcel.originAgencyName,
                    });
                    const waHref = buildWhatsAppUrl(activeParcel.recipientPhone, quickMsg);
                    const smsHref = buildSmsUrl(activeParcel.recipientPhone, quickMsg);
                    return (
                      <>
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl min-h-[40px]"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            WhatsApp Dest.
                          </a>
                        )}
                        {smsHref && (
                          <a
                            href={smsHref}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl min-h-[40px]"
                          >
                            SMS
                          </a>
                        )}
                      </>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={() => void handleOpenMovementsPdf(activeParcel)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl min-h-[40px]"
                  >
                    <FileText className="w-4 h-4" />
                    Mouvements PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabelParcel(activeParcel)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl min-h-[40px]"
                  >
                    <Printer className="w-4 h-4" />
                    Étiquette QR
                  </button>
                </div>
              </div>

              {/* Multi-piece checklist */}
              {(activeParcel.parcelCount || 1) > 1 && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">
                      Contrôle multi-pièces ({(activeParcel.scannedPieces || []).length}/{activeParcel.parcelCount})
                    </span>
                    <span className="text-slate-500">Cliquez ou scannez chaque sous-étiquette</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Array.from({ length: activeParcel.parcelCount || 1 }, (_, i) => i + 1).map((n) => {
                      const checked = (activeParcel.scannedPieces || []).includes(n);
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => void handleTogglePiece(activeParcel, n)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border min-h-[36px] transition-colors ${
                            checked
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {checked ? '✓ ' : ''}Pièce {n}/{activeParcel.parcelCount}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Storage fee & Return to sender alert */}
              {(() => {
                const storage = computeStorageFees(activeParcel);
                if (!storage.isOverdue && (!activeParcel.returnStatus || activeParcel.returnStatus === 'aucun')) {
                  return null;
                }
                return (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="text-amber-950 space-y-0.5">
                      <div className="font-bold">
                        {storage.isOverdue
                          ? `Magasinage dépassé : ${storage.daysInAgency} j en agence (${storage.billableDays} j facturables · ${formatMGA(storage.feeMGA)})`
                          : `Statut retour : ${activeParcel.returnStatus}`}
                      </div>
                      {activeParcel.returnStatus && activeParcel.returnStatus !== 'aucun' && (
                        <div className="text-amber-800">
                          Retour expéditeur : <span className="font-semibold">{activeParcel.returnStatus}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(!activeParcel.returnStatus || activeParcel.returnStatus === 'aucun') && (
                        <button
                          type="button"
                          disabled={savingReturn}
                          onClick={() => void handleReturnToSender(activeParcel, 'demande')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-700 hover:bg-amber-800 text-white font-semibold rounded-xl min-h-[36px]"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retour expéditeur
                        </button>
                      )}
                      {activeParcel.returnStatus === 'demande' && (
                        <button
                          type="button"
                          disabled={savingReturn}
                          onClick={() => void handleReturnToSender(activeParcel, 'retourne')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl min-h-[36px]"
                        >
                          Marquer retourné
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Partial payment tranches */}
              {activeParcel.status !== 'annule' && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-900">Encaissements / Paiements partiels</span>
                    <span className="tabular-nums font-semibold text-slate-700">
                      Payé :{' '}
                      <span className="text-emerald-700">
                        {formatMGA(
                          activeParcel.paidAmountMGA ??
                            (activeParcel.paymentStatus === 'paye' ? activeParcel.priceMGA : 0)
                        )}
                      </span>{' '}
                      · Reste :{' '}
                      <span className="text-amber-800">
                        {formatMGA(
                          activeParcel.remainingAmountMGA ??
                            (activeParcel.paymentStatus === 'paye' ? 0 : activeParcel.priceMGA)
                        )}
                      </span>
                    </span>
                  </div>
                  {activePayments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activePayments.map((pay) => (
                        <span
                          key={pay.id}
                          className="px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono text-[11px] text-slate-700"
                        >
                          +{formatMGA(pay.amountMGA)} · {PAYMENT_METHOD_LABELS[pay.method]}
                          {pay.reference ? ` (${pay.reference})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {(activeParcel.remainingAmountMGA ?? (activeParcel.paymentStatus === 'paye' ? 0 : activeParcel.priceMGA)) > 0 && (
                    <div className="space-y-2.5">
                      <form onSubmit={(e) => void handleRecordPartialPayment(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="number"
                          min={1}
                          step={100}
                          value={partialAmount}
                          onChange={(e) => setPartialAmount(e.target.value)}
                          placeholder="Montant Ar"
                          className="sm:col-span-3 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs min-h-[38px]"
                        />
                        <select
                          value={partialMethod}
                          onChange={(e) => setPartialMethod(e.target.value as PaymentMethod)}
                          className="sm:col-span-3 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs min-h-[38px]"
                        >
                          {Object.entries(PAYMENT_METHOD_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={partialRef}
                          onChange={(e) => setPartialRef(e.target.value)}
                          placeholder="Réf. Mobile Money (opt.)"
                          className="sm:col-span-3 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs min-h-[38px]"
                        />
                        <button
                          type="submit"
                          disabled={savingPartial || !isOnline}
                          className="sm:col-span-3 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold rounded-lg min-h-[38px]"
                        >
                          {savingPartial ? 'Enregistrement...' : 'Encaisser tranche'}
                        </button>
                      </form>
                      {isDirectTransferMethod(partialMethod) && (
                        <MobilePaymentInfoCard
                          accounts={paymentAccounts}
                          method={partialMethod}
                          agencyId={effectiveAgencyId || activeParcel.currentAgencyId || activeParcel.originAgencyId}
                          amountMGA={
                            Number(partialAmount) > 0
                              ? Number(partialAmount)
                              : activeParcel.remainingAmountMGA ??
                                (activeParcel.paymentStatus === 'paye' ? 0 : activeParcel.priceMGA)
                          }
                          trackingCode={activeParcel.trackingCode}
                          compact
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeParcel.status === 'livre' || activeParcel.status === 'annule' ? (
                <div className="p-4 bg-slate-50 rounded-xl text-sm text-slate-700">
                  Ce colis est clôturé ({PARCEL_STATUS_META[activeParcel.status].label}). Seul un administrateur peut modifier un statut final avec justification.
                </div>
              ) : (
                <div className="space-y-4">
                  {transitRoute && (
                    <TransitPointSelector
                      stops={transitRoute.stops}
                      selectedStopId={selectedTransitStopId}
                      customPointText={customTransitText}
                      onSelectStopId={setSelectedTransitStopId}
                      onChangeCustomPointText={setCustomTransitText}
                      disabled={savingUpdate}
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Véhicule associé</label>
                      <AdaptiveChoiceField
                        ariaLabel="Véhicule associé"
                        value={selectedVehicleId}
                        onChange={setSelectedVehicleId}
                        options={[
                          { value: '', label: 'Aucun véhicule modifié' },
                          ...vehicles
                            .filter((v) => v.isActive !== false || v.id === selectedVehicleId)
                            .map((v) => ({
                              value: v.id,
                              label: `${v.plateNumber} — ${v.driverName || v.type}`,
                            })),
                        ]}
                        selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Statut paiement</label>
                      <AdaptiveChoiceField
                        ariaLabel="Statut paiement"
                        value={paymentUpdate}
                        onChange={(v) => setPaymentUpdate(v as PaymentStatus)}
                        options={Object.entries(PAYMENT_STATUS_LABELS).map(([k, lbl]) => ({
                          value: k,
                          label: lbl,
                        }))}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Note de pointage (optionnel)</label>
                    <input
                      type="text"
                      maxLength={300}
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      placeholder="Ex. Chargé dans fourgon, transbordement Bac Soanierana..."
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl min-h-[44px]"
                    />
                  </div>

                  {dynamicNextStep?.nextStatus === 'livre' && (
                    canDeliverParcel ? (
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                        <div className="text-xs font-bold text-slate-900">Preuve de livraison finale</div>
                        {activeParcel.pickupCode && (
                          <div className="p-3 bg-white border border-emerald-300 rounded-xl space-y-2">
                            <label className="flex items-center gap-1.5 text-xs font-bold text-emerald-950">
                              <KeyRound className="w-4 h-4 text-emerald-700" />
                              Code secret de retrait du destinataire (4 chiffres)
                            </label>
                            <div className="flex flex-wrap items-center gap-3">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={8}
                                disabled={bypassPickupCode}
                                value={pickupCodeInput}
                                onChange={(e) => setPickupCodeInput(e.target.value)}
                                placeholder="Ex. 4829"
                                className="w-40 px-3 py-2 text-sm font-mono font-bold tracking-widest border border-slate-300 rounded-xl min-h-[44px] disabled:bg-slate-100"
                              />
                              {canBypassPickupCode && (
                                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={bypassPickupCode}
                                    onChange={(e) => setBypassPickupCode(e.target.checked)}
                                    className="accent-emerald-700"
                                  />
                                  Contournement autorisé (responsable)
                                </label>
                              )}
                            </div>
                          </div>
                        )}
                        <div>
                          <label className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer hover:bg-slate-100 min-h-[44px]">
                            <Camera className="w-4 h-4 text-emerald-700" />
                            {deliveryPhoto ? 'Photo ajoutée (remplacer)' : 'Prendre / joindre photo de livraison'}
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={(e) => void handleDeliveryPhotoUpload(e)}
                              className="hidden"
                            />
                          </label>
                          {deliveryPhoto && (
                            <img
                              src={deliveryPhoto}
                              alt="Preuve de livraison"
                              className="mt-2 h-24 rounded-lg border border-slate-200 object-cover"
                            />
                          )}
                        </div>
                        <SignaturePad onChange={setSignatureData} />
                        {profile?.pinCode && (
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">Code PIN Agent (validation sensible)</label>
                            <input
                              type="password"
                              inputMode="numeric"
                              maxLength={8}
                              value={pinInput}
                              onChange={(e) => setPinInput(e.target.value)}
                              placeholder="PIN"
                              className="w-36 px-3 py-2 text-sm font-mono border border-slate-300 rounded-xl min-h-[44px]"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                        La confirmation de livraison finale est réservée aux agents disposant de cette responsabilité.
                      </div>
                    )
                  )}

                  {/* Primary 1-Tap Action + Quick Incident Buttons */}
                  <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                    {dynamicNextStep && (dynamicNextStep.nextStatus !== 'livre' || canDeliverParcel) && (
                      <button
                        type="button"
                        disabled={savingUpdate || Boolean(resolvedTransit.error)}
                        onClick={() => void handleStatusUpdate(dynamicNextStep.nextStatus, dynamicNextStep.defaultNote)}
                        className="flex-1 flex items-center justify-center gap-2 py-3.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold rounded-xl min-h-[48px]"
                      >
                        <Truck className="w-4 h-4" />
                        {savingUpdate ? 'Validation...' : dynamicNextStep.label}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={savingUpdate || Boolean(resolvedTransit.blockedMatch)}
                      onClick={() => void handleStatusUpdate('en_retard')}
                      className="py-3 px-4 bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 disabled:opacity-50 text-xs font-semibold rounded-xl min-h-[48px]"
                    >
                      Signaler retard
                    </button>
                    <button
                      type="button"
                      disabled={savingUpdate || Boolean(resolvedTransit.blockedMatch)}
                      onClick={() => void handleStatusUpdate('signale_perdu')}
                      className="py-3 px-4 bg-rose-50 border border-rose-300 text-rose-900 hover:bg-rose-100 disabled:opacity-50 text-xs font-semibold rounded-xl min-h-[48px]"
                    >
                      Signaler incident
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Agency Parcel Queue (1-tap selection with agency filtering) */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">File opérationnelle</h2>
                <p className="text-xs text-slate-500">
                  {queueFilter === 'my_agency'
                    ? `Colis rattachés à ${currentAgency?.city || 'votre agence'}`
                    : queueFilter === 'pickup'
                    ? 'Colis prêts au retrait ou en cours de livraison'
                    : 'Tous les colis actifs du corridor'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setQueueFilter('my_agency')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    queueFilter === 'my_agency'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Mon agence ({agencyQueueCounts.myAgencyCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueFilter('pickup')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    queueFilter === 'pickup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  À livrer / Retrait ({agencyQueueCounts.pickupCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQueueFilter('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    queueFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tout le réseau ({agencyQueueCounts.allCount})
                </button>
              </div>
            </div>
            {loading ? (
              <div className="p-6 text-sm text-slate-500">Chargement des colis...</div>
            ) : displayedQueueParcels.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 flex flex-wrap items-center justify-between gap-2">
                <span>Aucun colis dans ce filtre pour l&apos;instant.</span>
                {queueFilter !== 'all' && agencyQueueCounts.allCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setQueueFilter('all')}
                    className="text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    Voir tout le réseau ({agencyQueueCounts.allCount})
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {displayedQueueParcels.slice(0, 30).map((p) => {
                  const meta = PARCEL_STATUS_META[p.status];
                  return (
                    <button
                      key={p.trackingCode}
                      type="button"
                      onClick={() => void handleLookup(p.trackingCode, 'manual')}
                      className="w-full text-left px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 min-h-[56px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-bold text-sm text-slate-900">{p.trackingCode}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{p.originAgencyName} → {p.destinationAgencyName}</span>
                        </div>
                        <div className="text-xs text-slate-600 truncate mt-0.5">
                          {p.recipientName} · {meta.label}
                          {p.paymentStatus !== 'paye' ? ` · ${PAYMENT_STATUS_LABELS[p.paymentStatus]}` : ''}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-emerald-700 shrink-0">Ouvrir</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <AgentExtensionsPanel
            vehicles={vehicles}
            actorUid={firebaseUser.uid}
            actorName={profile?.displayName || firebaseUser.displayName || 'Agent'}
            agencyId={currentAgency?.id || ''}
            agencyName={currentAgency?.city || currentAgency?.name || 'Réseau'}
            expectedDailyCashMGA={todayCashSummary.paidMGA}
            notify={(msg, tone) => pushNotification(msg, tone === 'error' ? 'warning' : tone)}
          />
        </>
      )}

      {scannerOpen && (
        <QrScannerModal
          continuous={burstMode}
          onDetected={(code, method) => {
            if (!burstMode) {
              setScannerOpen(false);
            }
            setCodeQuery(code);
            void handleLookup(code, method);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}

      {labelParcel && (
        <ParcelLabelModal parcel={labelParcel} onClose={() => setLabelParcel(null)} />
      )}

      {printMovements && (
        <ParcelMovementsPrintModal
          trackingCode={printMovements.parcel.trackingCode}
          originLabel={printMovements.parcel.originAgencyName}
          destinationLabel={printMovements.parcel.destinationAgencyName}
          currentStatusLabel={PARCEL_STATUS_META[printMovements.parcel.status].label}
          weightKg={printMovements.parcel.weightKg}
          parcel={printMovements.parcel}
          movements={printMovements.events}
          onClose={() => setPrintMovements(null)}
        />
      )}
    </div>
  );
}
