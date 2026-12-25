import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  Image as ImageIcon,
  KeyRound,
  MapPin,
  MessageSquare,
  Package,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  Smartphone,
  Star,
  Truck,
  X,
} from 'lucide-react';
import { AdaptiveChoiceField } from '../components/AdaptiveChoiceField';
import { CorridorGeoMap } from '../components/CorridorGeoMap';
import { CorridorMapSvg } from '../components/CorridorMapSvg';
import { MobilePaymentInfoCard, isDirectTransferMethod } from '../components/MobilePaymentInfoCard';
import { MultiPhotoUploader, PendingPhotoItem } from '../components/MultiPhotoUploader';
import { ParcelMovementsPrintModal } from '../components/ParcelMovementsPrintModal';
import { PublicDeparturesPanel, RoadAdvisoryBanner } from '../components/PublicDeparturesPanel';
import { useAuth } from '../contexts/AuthContext';
import { useI18n } from '../contexts/I18nContext';
import { useNotification } from '../contexts/NotificationContext';
import {
  fetchDeliveryRatings,
  requestBrowserNotificationPermission,
  showLocalParcelNotification,
  submitDeliveryRating,
  uploadDisputePhotos,
} from '../services/extensionsService';
import {
  subscribeAgencies,
  subscribeCheckpoints,
  subscribeDepartures,
  subscribeMyParcels,
  subscribePaymentAccounts,
  subscribePublicTracking,
  subscribeRoadAdvisories,
  subscribeTariffs,
  subscribeVehicleLocations,
} from '../services/realtimeService';
import { buildParcelAlertMessage, buildWhatsAppUrl } from '../utils/clientAlert';
import { getNavIndex, navigateWithHistory, URL_SYNC_EVENT } from '../utils/historyNav';
import { buildRoutePreviewStops } from '../utils/transitRoute';
import {
  createDispute,
  createParcel,
  fetchAgencies,
  fetchCheckpoints,
  fetchDisputes,
  fetchParcels,
  fetchPublicTracking,
  fetchTariffs,
  getTodayDateKey,
  syncEntityPhotos,
} from '../services/logisticsService';
import {
  Agency,
  Checkpoint,
  DeliveryRating,
  Dispute,
  PARCEL_STATUS_META,
  Parcel,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PaymentAccount,
  PaymentMethod,
  RoadAdvisory,
  ScheduledDeparture,
  TRANSPORT_MODE_LABELS,
  Tariff,
  TrackingPublic,
  TrackingPublicEvent,
  TransportMode,
  VehicleLocation,
  buildMergedOptionList,
  calculateTariffPrice,
  computeStorageFees,
  formatDateTime,
  formatMGA,
  resolveOptionLabel,
} from '../types/logistics';

type PublicSubTab = 'track' | 'departures' | 'prices' | 'tariffs' | 'agencies' | 'my_parcels';

const VALID_PUBLIC_TABS: readonly PublicSubTab[] = [
  'track',
  'departures',
  'prices',
  'tariffs',
  'agencies',
  'my_parcels',
];

function readClientRouteFromUrl(): {
  tab: PublicSubTab;
  track: string;
  origin: string;
  dest: string;
} {
  if (typeof window === 'undefined') {
    return { tab: 'track', track: '', origin: '', dest: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab');
  const tab: PublicSubTab = VALID_PUBLIC_TABS.includes(rawTab as PublicSubTab)
    ? (rawTab as PublicSubTab)
    : 'track';
  return {
    tab,
    track: (params.get('track') || '').trim().toUpperCase(),
    origin: params.get('origin') || '',
    dest: params.get('dest') || '',
  };
}

interface PublicTrackingViewProps {
  initialTrackingCode?: string;
}

export function PublicTrackingView({ initialTrackingCode }: PublicTrackingViewProps) {
  const { firebaseUser, profile, effectiveRole, effectivePermissions, catalogOptions, openLoginModal } = useAuth();
  const { t } = useI18n();
  const { pushNotification } = useNotification();
  const initialRoute = useMemo(() => readClientRouteFromUrl(), []);
  const [subTab, setSubTab] = useState<PublicSubTab>(initialRoute.tab);
  const [navIndex, setNavIndex] = useState<number>(() => getNavIndex());
  const [codeInput, setCodeInput] = useState(initialRoute.track || initialTrackingCode || '');
  const [tracking, setTracking] = useState<TrackingPublic | null>(null);
  const [events, setEvents] = useState<TrackingPublicEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchedCode, setSearchedCode] = useState('');
  const searchedCodeRef = useRef('');
  searchedCodeRef.current = searchedCode;
  const [copied, setCopied] = useState(false);
  const [printMovementsTarget, setPrintMovementsTarget] = useState<{
    tracking: TrackingPublic;
    events: TrackingPublicEvent[];
  } | null>(null);

  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [tariffs, setTariffs] = useState<Tariff[]>([]);
  const [departures, setDepartures] = useState<ScheduledDeparture[]>([]);
  const [roadAdvisories, setRoadAdvisories] = useState<RoadAdvisory[]>([]);
  const [vehicleLocations, setVehicleLocations] = useState<VehicleLocation[]>([]);
  const [myParcels, setMyParcels] = useState<Parcel[]>([]);
  const [myDisputes, setMyDisputes] = useState<Dispute[]>([]);
  const [myRatings, setMyRatings] = useState<DeliveryRating[]>([]);
  const [proofParcel, setProofParcel] = useState<Parcel | null>(null);
  const [ratingTarget, setRatingTarget] = useState<string | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);
  const [payParcelTarget, setPayParcelTarget] = useState<string | null>(null);
  const [paySelectedMethod, setPaySelectedMethod] = useState<string>('mvola');
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const todayDateKey = useMemo(() => getTodayDateKey(), []);

  // Tariff Estimator state
  const [estOrigin, setEstOrigin] = useState('');
  const [estDest, setEstDest] = useState('');
  const [estWeight, setEstWeight] = useState(5);
  const [estDims, setEstDims] = useState('40x30x25');
  const [estMode, setEstMode] = useState<TransportMode>('standard');
  const [estFragile, setEstFragile] = useState(false);
  const [estValue, setEstValue] = useState(0);

  // Client shipment request modal state
  const [showNewRequest, setShowNewRequest] = useState(false);
  const [reqOriginId, setReqOriginId] = useState('');
  const [reqDestId, setReqDestId] = useState('');
  const [reqSenderName, setReqSenderName] = useState('');
  const [reqSenderPhone, setReqSenderPhone] = useState('');
  const [reqRecipientName, setReqRecipientName] = useState('');
  const [reqRecipientPhone, setReqRecipientPhone] = useState('');
  const [reqAddress, setReqAddress] = useState('');
  const [reqContent, setReqContent] = useState('');
  const [reqWeight, setReqWeight] = useState(3);
  const [reqCount, setReqCount] = useState(1);
  const [reqMode, setReqMode] = useState<TransportMode>('standard');
  const [reqFragile, setReqFragile] = useState(false);
  const [reqPayMethod, setReqPayMethod] = useState<PaymentMethod>('mvola');
  const [reqPendingPhotos, setReqPendingPhotos] = useState<PendingPhotoItem[]>([]);
  const [submittingReq, setSubmittingReq] = useState(false);

  // Dispute form state
  const [showDisputeForm, setShowDisputeForm] = useState(false);
  const [disputeReason, setDisputeReason] = useState('Retard anormal sur le trajet');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [disputePhone, setDisputePhone] = useState('');
  const [disputePhotos, setDisputePhotos] = useState<PendingPhotoItem[]>([]);

  // Real-time public corridor data (zero PII, bounded queries)
  useEffect(() => {
    const unsubAg = subscribeAgencies((ag) => {
      setAgencies(ag);
      if (ag.length > 0) {
        const firstId = ag[0].id;
        const lastId = ag[ag.length - 1].id;
        setEstOrigin((prev) => prev || firstId);
        setEstDest((prev) => prev || lastId);
        setReqOriginId((prev) => prev || firstId);
        setReqDestId((prev) => prev || lastId);
      }
    });
    const unsubTf = subscribeTariffs(setTariffs);
    const unsubCp = subscribeCheckpoints(setCheckpoints);
    const unsubDep = subscribeDepartures(setDepartures);
    const unsubAdv = subscribeRoadAdvisories(setRoadAdvisories);
    const unsubLoc = subscribeVehicleLocations(setVehicleLocations);
    const unsubPay = subscribePaymentAccounts(setPaymentAccounts);
    return () => {
      unsubAg();
      unsubTf();
      unsubCp();
      unsubDep();
      unsubAdv();
      unsubLoc();
      unsubPay();
    };
  }, []);

  // Real-time tracking updates for the currently viewed parcel
  const lastTrackedStatusRef = useRef<string>('');
  useEffect(() => {
    if (!searchedCode) {
      lastTrackedStatusRef.current = '';
      return;
    }
    return subscribePublicTracking(searchedCode, ({ tracking: liveTracking, events: liveEvents }) => {
      if (liveTracking) {
        if (lastTrackedStatusRef.current && lastTrackedStatusRef.current !== liveTracking.status) {
          const statusLabel = PARCEL_STATUS_META[liveTracking.status]?.shortLabel || liveTracking.status;
          pushNotification(`Mise à jour en direct (${liveTracking.trackingCode}) : ${statusLabel}`, 'info');
          showLocalParcelNotification(
            `Colis ${liveTracking.trackingCode}`,
            `${statusLabel} — ${liveTracking.currentCheckpoint || ''}`
          );
        }
        lastTrackedStatusRef.current = liveTracking.status;
        setTracking(liveTracking);
        setEvents(liveEvents);
      }
    });
  }, [searchedCode]);

  // Real-time client parcels when signed in
  const currentUid = firebaseUser?.uid || '';
  useEffect(() => {
    if (!currentUid) return;
    setReqSenderName(profile?.displayName || firebaseUser?.displayName || '');
  }, [currentUid, profile?.displayName, firebaseUser?.displayName]);

  useEffect(() => {
    if (!currentUid) {
      setMyParcels([]);
      setMyDisputes([]);
      setMyRatings([]);
      return;
    }
    void fetchDisputes(false, currentUid).then(setMyDisputes).catch(() => {});
    void fetchDeliveryRatings(false, currentUid).then(setMyRatings).catch(() => {});
    const unsubMy = subscribeMyParcels(currentUid, setMyParcels);
    return () => {
      unsubMy();
    };
  }, [currentUid]);

  const performLookup = useCallback(
    async (code: string, options?: { syncHistory?: boolean }) => {
      const clean = code.trim().toUpperCase();
      if (!clean) return;
      if (options?.syncHistory !== false) {
        navigateWithHistory({
          pathname: '/',
          params: {
            tab: null,
            track: clean,
          },
        });
        setNavIndex(getNavIndex());
        setSubTab('track');
      }
      setLoading(true);
      setSearchedCode(clean);
      searchedCodeRef.current = clean;
      try {
        const result = await fetchPublicTracking(clean);
        setTracking(result.tracking);
        setEvents(result.events);
        if (!result.tracking) {
          pushNotification(`Aucun colis trouvé pour le code ${clean}.`, 'warning');
        }
      } finally {
        setLoading(false);
      }
    },
    [pushNotification]
  );

  const navigateTab = useCallback(
    (
      nextTab: PublicSubTab,
      opts?: { track?: string | null; origin?: string; dest?: string }
    ) => {
      const trackParam =
        opts?.track !== undefined ? opts.track : searchedCodeRef.current || null;
      navigateWithHistory({
        pathname: '/',
        params: {
          tab: nextTab === 'track' ? null : nextTab,
          track: trackParam,
          origin: nextTab === 'tariffs' ? opts?.origin || undefined : null,
          dest: nextTab === 'tariffs' ? opts?.dest || undefined : null,
        },
      });
      setSubTab(nextTab);
      setNavIndex(getNavIndex());
    },
    []
  );

  useEffect(() => {
    const syncFromUrl = () => {
      const route = readClientRouteFromUrl();
      setSubTab(route.tab);
      setNavIndex(getNavIndex());
      if (route.origin) setEstOrigin(route.origin);
      if (route.dest) setEstDest(route.dest);

      if (route.track) {
        setCodeInput(route.track);
        if (route.track !== searchedCodeRef.current) {
          void performLookup(route.track, { syncHistory: false });
        }
      } else if (searchedCodeRef.current) {
        setCodeInput('');
        setSearchedCode('');
        searchedCodeRef.current = '';
        setTracking(null);
        setEvents([]);
        setShowDisputeForm(false);
      }
    };

    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener(URL_SYNC_EVENT, syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener(URL_SYNC_EVENT, syncFromUrl);
    };
  }, [performLookup]);

  useEffect(() => {
    const targetCode = (initialRoute.track || initialTrackingCode || '').trim().toUpperCase();
    if (targetCode && targetCode !== searchedCodeRef.current) {
      setCodeInput(targetCode);
      void performLookup(targetCode, { syncHistory: false });
    }
    if (initialRoute.origin) setEstOrigin(initialRoute.origin);
    if (initialRoute.dest) setEstDest(initialRoute.dest);
  }, [initialRoute, initialTrackingCode, performLookup]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void performLookup(codeInput, { syncHistory: true });
  };

  const transportModeOptions = useMemo(
    () => buildMergedOptionList(TRANSPORT_MODE_LABELS, catalogOptions, 'transport_mode'),
    [catalogOptions]
  );

  const paymentMethodOptions = useMemo(
    () => buildMergedOptionList(PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method'),
    [catalogOptions]
  );

  useEffect(() => {
    if (transportModeOptions.length > 0) {
      if (!transportModeOptions.some((o) => o.value === estMode)) {
        setEstMode(transportModeOptions[0].value);
      }
      if (!transportModeOptions.some((o) => o.value === reqMode)) {
        setReqMode(transportModeOptions[0].value);
      }
    }
    if (paymentMethodOptions.length > 0 && !paymentMethodOptions.some((o) => o.value === reqPayMethod)) {
      setReqPayMethod(paymentMethodOptions[0].value);
    }
  }, [transportModeOptions, paymentMethodOptions, estMode, reqMode, reqPayMethod]);

  const activeTariff = useMemo(
    () =>
      tariffs.find((t) => t.originAgencyId === estOrigin && t.destinationAgencyId === estDest) ||
      tariffs[0],
    [tariffs, estOrigin, estDest]
  );

  const estCustomMult = useMemo(
    () => transportModeOptions.find((m) => m.value === estMode)?.option?.multiplier,
    [transportModeOptions, estMode]
  );

  const estimatedPrice = useMemo(
    () => calculateTariffPrice(activeTariff, estWeight, estDims, estMode, estFragile, estValue, estCustomMult),
    [activeTariff, estWeight, estDims, estMode, estFragile, estValue, estCustomMult]
  );

  const reqTariff = useMemo(
    () =>
      tariffs.find((t) => t.originAgencyId === reqOriginId && t.destinationAgencyId === reqDestId) ||
      tariffs[0],
    [tariffs, reqOriginId, reqDestId]
  );

  const reqCustomMult = useMemo(
    () => transportModeOptions.find((m) => m.value === reqMode)?.option?.multiplier,
    [transportModeOptions, reqMode]
  );

  const reqEstimatedPrice = useMemo(
    () => calculateTariffPrice(reqTariff, reqWeight, '35x25x20', reqMode, reqFragile, 0, reqCustomMult),
    [reqTariff, reqWeight, reqMode, reqFragile, reqCustomMult]
  );

  const reqRoutePreview = useMemo(() => {
    const originAg = agencies.find((a) => a.id === reqOriginId);
    const destAg = agencies.find((a) => a.id === reqDestId);
    return buildRoutePreviewStops(originAg, destAg, agencies, checkpoints);
  }, [agencies, checkpoints, reqOriginId, reqDestId]);

  const handleCreateClientRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    const origin = agencies.find((a) => a.id === reqOriginId) || agencies[0];
    const dest = agencies.find((a) => a.id === reqDestId) || agencies[agencies.length - 1];
    if (!origin || !dest) return;

    setSubmittingReq(true);
    try {
      const created = await createParcel(
        {
          originAgency: origin,
          destinationAgency: dest,
          senderName: reqSenderName,
          senderPhone: reqSenderPhone,
          recipientName: reqRecipientName,
          recipientPhone: reqRecipientPhone,
          deliveryAddress: reqAddress || `Retrait agence ${dest.city}`,
          pickupPoint: dest.name,
          contentDescription: reqContent,
          parcelCount: reqCount,
          weightKg: reqWeight,
          dimensions: '35x25x20 cm',
          declaredValueMGA: 0,
          fragile: reqFragile,
          transportMode: reqMode,
          priceMGA: reqEstimatedPrice,
          paymentMethod: reqPayMethod,
          paymentStatus: 'non_paye',
          photoCount: reqPendingPhotos.length,
          ...(reqPendingPhotos[0]?.dataUrl ? { parcelPhotoDataUrl: reqPendingPhotos[0].dataUrl } : {}),
        },
        {
          uid: firebaseUser.uid,
          displayName: profile?.displayName || firebaseUser.displayName || 'Client',
          role: effectiveRole,
          permissions: effectivePermissions,
        }
      );
      if (reqPendingPhotos.length > 0) {
        await syncEntityPhotos('parcels', created.trackingCode, firebaseUser.uid, reqPendingPhotos, []);
      }
      pushNotification(
        `Demande enregistrée · Votre code de suivi unique est ${created.trackingCode}.`,
        'success',
        true
      );
      setReqPendingPhotos([]);
      setShowNewRequest(false);
      setCodeInput(created.trackingCode);
      await performLookup(created.trackingCode);
      const updatedList = await fetchParcels(effectiveRole, firebaseUser.uid, effectivePermissions);
      setMyParcels(updatedList);
    } catch (err) {
      console.error('Client request creation error:', err);
      pushNotification(
        "Impossible d'enregistrer votre demande pour le moment. Vérifiez votre connexion et réessayez.",
        'warning',
        true
      );
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleDisputeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !tracking) return;
    const disputeId = await createDispute(
      {
        trackingCode: tracking.trackingCode,
        reporterName: profile?.displayName || firebaseUser.displayName || 'Client',
        reporterPhone: disputePhone || profile?.phone || '',
        reason: disputeReason,
        description: disputeDesc,
      },
      firebaseUser.uid
    );
    if (disputePhotos.length > 0 && typeof disputeId === 'string') {
      await uploadDisputePhotos(disputeId, disputePhotos, firebaseUser.uid).catch(() => {});
    }
    pushNotification('Votre réclamation a bien été transmise au service client TanaColis.', 'success');
    setDisputeDesc('');
    setDisputePhotos([]);
    setShowDisputeForm(false);
    void fetchDisputes(false, firebaseUser.uid).then(setMyDisputes).catch(() => {});
  };

  const handleEnableBrowserAlerts = async () => {
    const res = await requestBrowserNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      pushNotification('Alertes navigateur activées.', 'success');
    } else if (res === 'denied') {
      pushNotification('Notifications bloquées dans les paramètres du navigateur.', 'warning');
    } else {
      pushNotification('Notifications non prises en charge sur ce navigateur.', 'info');
    }
  };

  const handleSubmitRating = async (trackingCode: string) => {
    if (!firebaseUser) return;
    try {
      const saved = await submitDeliveryRating({
        trackingCode,
        authorUid: firebaseUser.uid,
        authorName: profile?.displayName || firebaseUser.displayName || 'Client',
        stars: ratingStars,
        comment: ratingComment,
      });
      setMyRatings((prev) => [...prev.filter((r) => r.trackingCode !== trackingCode), saved]);
      setRatingTarget(null);
      setRatingComment('');
      setRatingStars(5);
      pushNotification(t('rating_thanks'), 'success');
    } catch {
      pushNotification("Impossible d'enregistrer la note.", 'error');
    }
  };

  const copyTrackingLink = () => {
    if (!tracking) return;
    const url = `${window.location.origin}/?track=${encodeURIComponent(tracking.trackingCode)}`;
    void navigator.clipboard.writeText(url);
    setCopied(true);
    pushNotification('Lien de suivi copié dans le presse-papiers.', 'info');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenMovementsPrintForCode = async (code: string) => {
    const res = await fetchPublicTracking(code);
    if (res.tracking) {
      setPrintMovementsTarget({ tracking: res.tracking, events: res.events });
    }
  };

  const statusMeta = tracking ? PARCEL_STATUS_META[tracking.status] : null;
  const activeTariffsList = useMemo(() => tariffs.filter((t) => t.isActive !== false), [tariffs]);
  const fallbackOriginCity = useMemo(
    () => (subTab === 'tariffs' ? agencies.find((a) => a.id === estOrigin)?.city : undefined),
    [subTab, agencies, estOrigin]
  );
  const fallbackDestCity = useMemo(
    () => (subTab === 'tariffs' ? agencies.find((a) => a.id === estDest)?.city : undefined),
    [subTab, agencies, estDest]
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
      {/* Hero & Search Anchor */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="max-w-2xl space-y-2">
          <p className="text-xs font-medium text-emerald-700">
            Corridor Est · Antananarivo — Toamasina — Soanierana-Ivongo — Mananara Nord
          </p>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
            Suivez votre colis sans appeler l&apos;agence
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            Saisissez votre code de suivi unique pour consulter la position exacte de votre envoi à chaque point de passage, même avec une connexion 3G faible.
          </p>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder={`Ex. ${todayDateKey}-0001`}
              aria-label="Code de suivi du colis"
              className="w-full pl-11 pr-4 py-3 text-base font-mono bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white min-h-[48px]"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors min-h-[48px] whitespace-nowrap shrink-0"
          >
            {loading ? 'Recherche...' : 'Suivre le colis'}
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div>
            {navIndex > 0 && (
              <button
                type="button"
                onClick={() => window.history.back()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors min-h-[34px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Retour
              </button>
            )}
          </div>
          {/* Segmented Sub-navigation */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {[
              { id: 'track', label: t('tab_track') },
              { id: 'departures', label: t('tab_departures') },
              { id: 'prices', label: t('tab_prices') },
              { id: 'tariffs', label: t('tab_estimate') },
              { id: 'agencies', label: t('tab_agencies') },
              { id: 'my_parcels', label: t('tab_my_parcels') },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigateTab(tab.id as PublicSubTab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[34px] ${
                  subTab === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* TAB: Public Departures & Road Advisories */}
      {subTab === 'departures' && (
        <PublicDeparturesPanel departures={departures} advisories={roadAdvisories} />
      )}

      {/* TAB 1: Tracking Result */}
      {subTab === 'track' && (
        <section className="space-y-6">
          {!searchedCode && !loading && (
            <>
              <RoadAdvisoryBanner advisories={roadAdvisories} />
              <PublicDeparturesPanel
                departures={departures}
                advisories={roadAdvisories}
                compact
                onViewAll={() => navigateTab('departures')}
              />
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    Points de contrôle du réseau
                  </h2>
                  <span className="text-xs text-slate-500">
                    {(checkpoints.filter((c) => c.isActive !== false).length || agencies.filter((a) => a.isActive !== false).length)} point(s) configuré(s)
                  </span>
                </div>
                <CorridorMapSvg progress={0} checkpoints={checkpoints} agencies={agencies} />
              </div>
            </>
          )}

          {searchedCode && !loading && !tracking && (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
              <Package className="w-10 h-10 text-slate-400 mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">
                Aucun colis trouvé pour <span className="font-mono">{searchedCode}</span>
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Vérifiez le code inscrit sur votre reçu d&apos;agence (exemple : {todayDateKey}-0001). Si le colis vient d&apos;être déposé, patientez quelques instants.
              </p>
            </div>
          )}

          {tracking && statusMeta && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
              {/* Header row */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-5">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-mono font-bold text-sm text-slate-900">{tracking.trackingCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tracking.originCity} → {tracking.destinationCity}</span>
                    {tracking.recipientInitials && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Dest. {tracking.recipientInitials}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    {statusMeta.tone === 'emerald' ? (
                      <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
                    ) : statusMeta.tone === 'crimson' ? (
                      <AlertCircle className="w-6 h-6 text-rose-600 shrink-0" />
                    ) : statusMeta.tone === 'amber' ? (
                      <Truck className="w-6 h-6 text-amber-600 shrink-0" />
                    ) : (
                      <Clock className="w-6 h-6 text-slate-600 shrink-0" />
                    )}
                    <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                      {tracking.statusLabel}
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Dernier pointage : {tracking.currentCheckpoint} · Mis à jour le {formatDateTime(tracking.updatedAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      document
                        .getElementById('carte-geographique-colis')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-xl min-h-[44px]"
                  >
                    <MapPin className="w-4 h-4" />
                    Carte géographique
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintMovementsTarget({ tracking, events })}
                    className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl min-h-[44px]"
                  >
                    <Printer className="w-4 h-4" />
                    Mouvements PDF
                  </button>
                  <button
                    type="button"
                    onClick={copyTrackingLink}
                    className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl min-h-[44px]"
                  >
                    <Copy className="w-4 h-4" />
                    {copied ? 'Lien copié' : 'Copier le lien'}
                  </button>
                  {notifPerm !== 'unsupported' && (
                    <button
                      type="button"
                      onClick={() => void handleEnableBrowserAlerts()}
                      className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium rounded-xl min-h-[44px] border ${
                        notifPerm === 'granted'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Bell className="w-4 h-4" />
                      {notifPerm === 'granted' ? t('alerts_enabled') : t('enable_alerts')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!firebaseUser) {
                        openLoginModal();
                      } else {
                        setShowDisputeForm((v) => !v);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl min-h-[44px]"
                  >
                    <ShieldAlert className="w-4 h-4" />
                    Signaler un problème
                  </button>
                </div>
              </div>

              {/* Corridor Visualization */}
              <CorridorMapSvg
                originCity={tracking.originCity}
                destinationCity={tracking.destinationCity}
                currentCheckpoint={tracking.currentCheckpoint}
                status={tracking.status}
                progress={tracking.corridorProgress}
                checkpoints={checkpoints}
                agencies={agencies}
              />

              {/* Clean unboxed parcel metrics strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-slate-100 text-sm">
                <div>
                  <div className="text-xs text-slate-500">Contenu / Poids</div>
                  <div className="font-semibold text-slate-900 tabular-nums mt-0.5">
                    {tracking.parcelCount || 1} colis · {tracking.weightKg || '—'} kg
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Mode d&apos;acheminement</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {tracking.transportMode
                      ? resolveOptionLabel(tracking.transportMode, TRANSPORT_MODE_LABELS, catalogOptions, 'transport_mode')
                      : 'Standard'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Statut paiement</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {tracking.paymentStatus ? PAYMENT_STATUS_LABELS[tracking.paymentStatus] : '—'}
                    {tracking.fragile ? ' · Fragile' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Délai estimé</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {tracking.hasDeliveryProof ? 'Preuve de livraison enregistrée' : tracking.estimatedArrivalText || '24 à 48h'}
                  </div>
                </div>
              </div>

              {tracking.paymentStatus !== 'paye' &&
                tracking.status !== 'annule' &&
                paymentAccounts.some((a) => a.isActive && isDirectTransferMethod(a.method)) && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-emerald-700" />
                        Payer ce colis via Mobile Money
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(
                          new Set(
                            paymentAccounts
                              .filter((a) => a.isActive && isDirectTransferMethod(a.method))
                              .map((a) => a.method)
                          )
                        ).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPaySelectedMethod(m)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              paySelectedMethod === m
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {resolveOptionLabel(m, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method')}
                          </button>
                        ))}
                      </div>
                    </div>
                    <MobilePaymentInfoCard
                      accounts={paymentAccounts}
                      method={
                        paymentAccounts.some((a) => a.isActive && a.method === paySelectedMethod)
                          ? paySelectedMethod
                          : paymentAccounts.find((a) => a.isActive && isDirectTransferMethod(a.method))?.method ||
                            'mvola'
                      }
                      trackingCode={tracking.trackingCode}
                      compact
                    />
                  </div>
                )}

              {showDisputeForm && firebaseUser && (
                <form onSubmit={handleDisputeSubmit} className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900">Ouvrir une réclamation pour {tracking.trackingCode}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Motif</label>
                      <AdaptiveChoiceField
                        ariaLabel="Motif de la réclamation"
                        value={disputeReason}
                        onChange={setDisputeReason}
                        options={[
                          { value: 'Retard anormal sur le trajet', label: 'Retard anormal sur le trajet' },
                          { value: 'Colis endommagé', label: 'Colis endommagé' },
                          { value: 'Erreur de destination', label: 'Erreur de destination' },
                          { value: 'Colis introuvable', label: 'Colis introuvable' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Votre téléphone</label>
                      <input
                        type="tel"
                        required
                        value={disputePhone}
                        onChange={(e) => setDisputePhone(e.target.value)}
                        placeholder="+261 34 ..."
                        className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[44px]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Détails de la demande</label>
                    <textarea
                      required
                      minLength={5}
                      value={disputeDesc}
                      onChange={(e) => setDisputeDesc(e.target.value)}
                      rows={3}
                      placeholder="Décrivez brièvement le problème constaté..."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <MultiPhotoUploader
                    label="Photos justificatives (max 5, facultatif)"
                    existingPhotos={[]}
                    pendingPhotos={disputePhotos}
                    removedExistingIds={[]}
                    onAddPending={(items) => setDisputePhotos((prev) => [...prev, ...items].slice(0, 5))}
                    onRemovePending={(tempId) =>
                      setDisputePhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                    }
                    onToggleRemoveExisting={() => {}}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDisputeForm(false)}
                      className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 min-h-[40px]"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg min-h-[40px]"
                    >
                      Envoyer la réclamation
                    </button>
                  </div>
                </form>
              )}

              {firebaseUser &&
                myDisputes.filter((d) => d.trackingCode === tracking.trackingCode).length > 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2">
                    <div className="text-xs font-bold text-amber-900">
                      Vos réclamations sur ce colis
                    </div>
                    {myDisputes
                      .filter((d) => d.trackingCode === tracking.trackingCode)
                      .map((d) => (
                        <div key={d.id} className="bg-white border border-amber-100 rounded-lg p-3 space-y-1 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{d.reason}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                              {d.status === 'ouvert'
                                ? 'Ouvert'
                                : d.status === 'en_cours'
                                ? 'En cours'
                                : d.status === 'resolu'
                                ? 'Résolu'
                                : 'Rejeté'}
                            </span>
                          </div>
                          <p className="text-slate-600">{d.description}</p>
                          {d.resolutionNote && (
                            <div className="mt-1.5 pt-1.5 border-t border-slate-100 text-emerald-900 bg-emerald-50 rounded px-2.5 py-2">
                              <span className="font-semibold">
                                Réponse administration{d.resolvedByName ? ` (${d.resolvedByName})` : ''} :
                              </span>{' '}
                              {d.resolutionNote}
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                )}

              {/* Chronological Step History */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">Historique des étapes</h3>
                  <span className="text-xs text-slate-500 tabular-nums">{events.length} mouvement(s)</span>
                </div>
                {events.length === 0 ? (
                  <p className="text-sm text-slate-500">Aucun événement enregistré pour le moment.</p>
                ) : (
                  <ol className="divide-y divide-slate-100">
                    {events.map((evt, idx) => (
                      <li key={evt.id} className="py-3.5 flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <div
                            className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${
                              idx === 0 ? 'bg-emerald-700' : 'bg-slate-300'
                            }`}
                          />
                          <div>
                            <div className="text-sm font-semibold text-slate-900">{evt.statusLabel}</div>
                            <div className="text-xs text-slate-600 mt-0.5">
                              {evt.checkpointName}
                              {evt.note ? ` · ${evt.note}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-mono text-slate-500 tabular-nums shrink-0 text-right">
                          {formatDateTime(evt.createdAt)}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Official Admin Shipping Prices Table */}
      {subTab === 'prices' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Grille officielle des prix d&apos;envoi</h2>
              <p className="text-sm text-slate-600 mt-1">
                Tarifs en vigueur enregistrés par l&apos;administration sur l&apos;axe Antananarivo — Toamasina — Mananara Nord.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateTab('tariffs')}
              className="px-4 py-2.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl min-h-[44px] self-start sm:self-auto whitespace-nowrap"
            >
              Simuler un colis exact
            </button>
          </div>

          {activeTariffsList.length === 0 ? (
            <p className="text-sm text-slate-500">Aucun tarif configuré pour le moment.</p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <th className="py-3 px-4 font-semibold">Trajet / Ligne</th>
                    <th className="py-3 px-4 font-semibold text-right">Prise en charge</th>
                    <th className="py-3 px-4 font-semibold text-right">Prix / kg</th>
                    <th className="py-3 px-4 font-semibold text-right">Fragile</th>
                    <th className="py-3 px-4 font-semibold text-right">Express</th>
                    <th className="py-3 px-4 font-semibold text-right">Délai estimé</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeTariffsList.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{t.label}</div>
                        <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                          Volume : {formatMGA(t.pricePerVolumeM3MGA || 0)}/m³ · Assurance : {t.insuranceRatePercent ?? 0}%
                          {t.promoDiscountPercent ? ` · Remise promo -${t.promoDiscountPercent}%` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatMGA(t.basePriceMGA)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatMGA(t.pricePerKgMGA)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        +{formatMGA(t.fragileSurchargeMGA || 0)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        ×{t.expressMultiplier || 1.4}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {t.estimatedHours ? `${t.estimatedHours} h` : '24 – 48 h'}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEstOrigin(t.originAgencyId);
                            setEstDest(t.destinationAgencyId);
                            navigateTab('tariffs', {
                              origin: t.originAgencyId,
                              dest: t.destinationAgencyId,
                            });
                          }}
                          className="text-xs font-semibold text-emerald-700 hover:underline px-2 py-1"
                        >
                          Estimer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Tariff Estimator */}
      {subTab === 'tariffs' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Simulateur de tarif d&apos;expédition</h2>
            <p className="text-sm text-slate-600 mt-1">
              Estimez vos frais de transport selon la destination, le poids, le volume et les options.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Agence de départ</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence de départ"
                  value={estOrigin}
                  onChange={setEstOrigin}
                  options={
                    agencies.length === 0
                      ? [{ value: '', label: 'Aucune agence configurée' }]
                      : agencies.map((a) => ({ value: a.id, label: a.name }))
                  }
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Agence de destination</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence de destination"
                  value={estDest}
                  onChange={setEstDest}
                  options={
                    agencies.length === 0
                      ? [{ value: '', label: 'Aucune agence configurée' }]
                      : agencies.map((a) => ({ value: a.id, label: a.name }))
                  }
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Poids total (kg)</label>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={estWeight}
                  onChange={(e) => setEstWeight(Math.max(0.5, Number(e.target.value)))}
                  className="w-full px-3 py-2.5 text-sm font-mono tabular-nums border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dimensions L×l×H (cm)</label>
                <input
                  type="text"
                  value={estDims}
                  onChange={(e) => setEstDims(e.target.value)}
                  placeholder="40x30x25"
                  className="w-full px-3 py-2.5 text-sm font-mono border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Mode de transport</label>
                <AdaptiveChoiceField
                  ariaLabel="Mode de transport"
                  value={estMode}
                  onChange={(v) => setEstMode(v as TransportMode)}
                  options={transportModeOptions.map((m) => ({ value: m.value, label: m.label }))}
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Valeur déclarée (assurance MGA)</label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={estValue}
                  onChange={(e) => setEstValue(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2.5 text-sm font-mono tabular-nums border border-slate-300 rounded-xl min-h-[44px]"
                />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={estFragile}
                  onChange={(e) => setEstFragile(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-700"
                />
                Colis fragile (emballage protégé & manutention prioritaire)
              </label>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-500">Tarif estimé tout compris</div>
                <div className="text-3xl font-extrabold font-mono text-slate-900 tabular-nums">
                  {formatMGA(estimatedPrice)}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Règlement accepté en agence (Espèces) ou Mobile Money : MVola, Orange Money, Airtel Money.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReqOriginId(estOrigin);
                  setReqDestId(estDest);
                  setReqWeight(estWeight);
                  setReqMode(estMode);
                  setReqFragile(estFragile);
                  navigateTab('my_parcels');
                  if (firebaseUser) setShowNewRequest(true);
                }}
                className="w-full py-3 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl min-h-[44px]"
              >
                Préparer cet envoi
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 4: Agencies Directory */}
      {subTab === 'agencies' && (
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {agencies.length === 0 ? (
            <div className="sm:col-span-2 bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              Aucune agence enregistrée pour le moment.
            </div>
          ) : (
            agencies.map((ag) => (
            <div key={ag.id} className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-emerald-700 font-semibold">
                      Point {ag.corridorOrder} · {ag.code}
                    </span>
                    {ag.isBlocked ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-700">
                        Suspendue
                      </span>
                    ) : !ag.isActive ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                        Fermée temporairement
                      </span>
                    ) : null}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{ag.name}</h3>
                </div>
                <MapPin className="w-5 h-5 text-slate-400 shrink-0" />
              </div>
              <p className="text-sm text-slate-600">{ag.address || ag.city}</p>
              <div className="text-xs text-slate-500 space-y-1 pt-2 border-t border-slate-100 tabular-nums">
                <div>Horaires : {ag.openingHours || '07h00 – 17h30'} ({ag.openDays || 'Lun – Sam'})</div>
                <div>Contact agence : {ag.phone || '—'}</div>
                {ag.managerName && <div>Responsable : {ag.managerName}</div>}
              </div>
            </div>
          )))}
        </section>
      )}

      {/* TAB 5: Client My Parcels & New Shipment Request Modal */}
      {subTab === 'my_parcels' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Mes expéditions & demandes</h2>
              <p className="text-sm text-slate-600 mt-0.5">
                Créez une demande d&apos;envoi avant de passer en agence et imprimez vos mouvements PDF à tout moment.
              </p>
            </div>
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => setShowNewRequest(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl min-h-[44px] whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Nouvel envoi
              </button>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl min-h-[44px] whitespace-nowrap shrink-0"
              >
                Se connecter pour gérer mes colis
              </button>
            )}
          </div>

          {firebaseUser && (
            <div className="space-y-6">
              <div className="divide-y divide-slate-100">
                {myParcels.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4">Aucun colis associé à ce compte pour le moment.</p>
                ) : (
                  myParcels.map((p) => {
                    const showPickupCode = Boolean(p.pickupCode) && p.status !== 'livre' && p.status !== 'annule';
                    const shareMsg = showPickupCode
                      ? buildParcelAlertMessage({
                          parcel: p,
                          status: p.status,
                          checkpointCity: p.currentAgencyName || p.originAgencyName,
                          includePickupCode: true,
                        })
                      : '';
                    const shareWaUrl = showPickupCode ? buildWhatsAppUrl(p.recipientPhone, shareMsg) : null;

                    const storageInfo = computeStorageFees(p);
                    const existingRating = myRatings.find((r) => r.trackingCode === p.trackingCode);
                    const hasProof = Boolean(p.deliveryPhotoDataUrl || p.recipientSignatureDataUrl);

                    return (
                      <div key={p.trackingCode} className="py-4 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-mono font-bold text-sm text-slate-900">{p.trackingCode}</span>
                              <span aria-hidden="true">·</span>
                              <span>{p.originAgencyName} → {p.destinationAgencyName}</span>
                              {showPickupCode && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-bold">
                                  <KeyRound className="w-3 h-3" />
                                  Code retrait : {p.pickupCode}
                                </span>
                              )}
                              {storageInfo.isOverdue && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                                  Magasinage : +{formatMGA(storageInfo.feeMGA)} ({storageInfo.daysInAgency}j)
                                </span>
                              )}
                            </div>
                            <div className="text-sm text-slate-700 mt-0.5">
                              {p.contentDescription} · {PARCEL_STATUS_META[p.status]?.label}
                              {p.parcelCount > 1 && Array.isArray(p.scannedPieces) && (
                                <span className="text-xs text-emerald-700 font-semibold ml-2">
                                  ({p.scannedPieces.length}/{p.parcelCount} pièces pointées)
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                            {hasProof && (
                              <button
                                type="button"
                                onClick={() => setProofParcel(p)}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-3 py-1.5 rounded-lg min-h-[36px]"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                {t('delivery_proof')}
                              </button>
                            )}
                            {p.paymentStatus !== 'paye' &&
                              p.status !== 'annule' &&
                              paymentAccounts.some((a) => a.isActive && isDirectTransferMethod(a.method)) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const isClosing = payParcelTarget === p.trackingCode;
                                    setPayParcelTarget(isClosing ? null : p.trackingCode);
                                    if (!isClosing) {
                                      setPaySelectedMethod(
                                        isDirectTransferMethod(p.paymentMethod) &&
                                          paymentAccounts.some((a) => a.isActive && a.method === p.paymentMethod)
                                          ? p.paymentMethod
                                          : paymentAccounts.find((a) => a.isActive && isDirectTransferMethod(a.method))?.method ||
                                            'mvola'
                                      );
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-3 py-1.5 rounded-lg min-h-[36px]"
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                  Payer via Mobile
                                </button>
                              )}
                            {p.status === 'livre' && !existingRating && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRatingTarget(ratingTarget === p.trackingCode ? null : p.trackingCode);
                                  setRatingStars(5);
                                  setRatingComment('');
                                }}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 px-3 py-1.5 rounded-lg min-h-[36px]"
                              >
                                <Star className="w-3.5 h-3.5" />
                                {t('rate_delivery')}
                              </button>
                            )}
                            {existingRating && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1.5 rounded-lg">
                                <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                                {existingRating.stars}/5
                              </span>
                            )}
                            {shareWaUrl && (
                              <a
                                href={shareWaUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-3 py-1.5 rounded-lg min-h-[36px]"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                Envoyer code
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleOpenMovementsPrintForCode(p.trackingCode)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg min-h-[36px]"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCodeInput(p.trackingCode);
                                void performLookup(p.trackingCode, { syncHistory: true });
                              }}
                              className="text-xs font-semibold text-emerald-700 hover:underline min-h-[36px] px-2"
                            >
                              Suivre ce colis
                            </button>
                          </div>
                        </div>

                        {payParcelTarget === p.trackingCode && (
                          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              {Array.from(
                                new Set(
                                  paymentAccounts
                                    .filter((a) => a.isActive && isDirectTransferMethod(a.method))
                                    .map((a) => a.method)
                                )
                              ).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setPaySelectedMethod(m)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                                    paySelectedMethod === m
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  {resolveOptionLabel(m, PAYMENT_METHOD_LABELS, catalogOptions, 'payment_method')}
                                </button>
                              ))}
                            </div>
                            <MobilePaymentInfoCard
                              accounts={paymentAccounts}
                              method={paySelectedMethod}
                              agencyId={p.originAgencyId}
                              amountMGA={
                                p.remainingAmountMGA ?? (p.paymentStatus === 'paye' ? 0 : p.priceMGA)
                              }
                              trackingCode={p.trackingCode}
                            />
                          </div>
                        )}

                        {ratingTarget === p.trackingCode && (
                          <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 space-y-3">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">{t('rate_delivery')} :</span>
                              <div className="flex items-center gap-1">
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() => setRatingStars(n)}
                                    className="p-1"
                                    aria-label={`${n} étoiles`}
                                  >
                                    <Star
                                      className={`w-5 h-5 ${
                                        n <= ratingStars ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                                      }`}
                                    />
                                  </button>
                                ))}
                              </div>
                            </div>
                            <input
                              value={ratingComment}
                              onChange={(e) => setRatingComment(e.target.value)}
                              placeholder="Commentaire facultatif (rapidité, état du colis, accueil)..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setRatingTarget(null)}
                                className="px-3 py-1.5 text-xs text-slate-600"
                              >
                                Annuler
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSubmitRating(p.trackingCode)}
                                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                              >
                                {t('submit_rating')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {myDisputes.length > 0 && (
                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Mes réclamations &amp; réponses de l&apos;administration
                  </h3>
                  <div className="space-y-2.5">
                    {myDisputes.map((d) => (
                      <div key={d.id} className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{d.trackingCode}</span>
                            <span className="font-semibold text-slate-700">· {d.reason}</span>
                          </div>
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
                            {d.status === 'ouvert'
                              ? 'Ouvert'
                              : d.status === 'en_cours'
                              ? 'En cours'
                              : d.status === 'resolu'
                              ? 'Résolu'
                              : 'Rejeté'}
                          </span>
                        </div>
                        <p className="text-slate-600">{d.description}</p>
                        {d.resolutionNote && (
                          <div className="mt-2 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-emerald-950">
                            <span className="font-semibold">
                              Réponse administration{d.resolvedByName ? ` (${d.resolvedByName})` : ''} :
                            </span>{' '}
                            {d.resolutionNote}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Bottom of Client Space: Interactive Geographic Map for Parcel Route & Destination */}
      <CorridorGeoMap
        tracking={tracking}
        events={events}
        checkpoints={checkpoints}
        agencies={agencies}
        fallbackOriginCity={fallbackOriginCity}
        fallbackDestCity={fallbackDestCity}
        vehicleLocations={vehicleLocations}
      />

      {/* Delivery Proof Modal (Authenticated Owner) */}
      {proofParcel && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-slate-900">{t('delivery_proof')}</h3>
                <p className="text-xs font-mono text-slate-500">{proofParcel.trackingCode}</p>
              </div>
              <button
                type="button"
                onClick={() => setProofParcel(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="text-xs text-slate-600">
                Horodatage : <strong className="text-slate-900">{formatDateTime(proofParcel.updatedAt)}</strong>
              </div>
              {proofParcel.deliveryPhotoDataUrl && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700">Photo de remise</div>
                  <img
                    src={proofParcel.deliveryPhotoDataUrl}
                    alt={`Preuve de livraison ${proofParcel.trackingCode}`}
                    className="w-full max-h-64 object-contain rounded-xl border border-slate-200 bg-slate-50"
                  />
                </div>
              )}
              {proofParcel.recipientSignatureDataUrl && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700">Signature du destinataire</div>
                  <img
                    src={proofParcel.recipientSignatureDataUrl}
                    alt={`Signature ${proofParcel.trackingCode}`}
                    className="w-full h-32 object-contain rounded-xl border border-slate-200 bg-white"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Client New Shipment Request Pop-up Modal */}
      {showNewRequest && firebaseUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleCreateClientRequest}
            className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Pré-enregistrement de colis</h3>
                <p className="text-xs text-slate-500">Le code du jour ({todayDateKey}-XXXX) sera attribué automatiquement.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewRequest(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Agence départ</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence départ"
                  value={reqOriginId}
                  onChange={setReqOriginId}
                  options={
                    agencies.length === 0
                      ? [{ value: '', label: 'Aucune agence configurée' }]
                      : agencies.map((a) => ({ value: a.id, label: a.name }))
                  }
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Agence destination</label>
                <AdaptiveChoiceField
                  ariaLabel="Agence destination"
                  value={reqDestId}
                  onChange={setReqDestId}
                  options={
                    agencies.length === 0
                      ? [{ value: '', label: 'Aucune agence configurée' }]
                      : agencies.map((a) => ({ value: a.id, label: a.name }))
                  }
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Mode de transport</label>
                <AdaptiveChoiceField
                  ariaLabel="Mode de transport"
                  value={reqMode}
                  onChange={(v) => setReqMode(v as TransportMode)}
                  options={transportModeOptions.map((m) => ({ value: m.value, label: m.label }))}
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              {reqRoutePreview.length > 0 && (
                <div className="sm:col-span-2 lg:col-span-3 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-emerald-800">Points de transit prévus :</span>
                  {reqRoutePreview.map((stop, idx) => (
                    <React.Fragment key={`${stop.id}-${idx}`}>
                      <span className="font-medium">{stop.city}</span>
                      {idx < reqRoutePreview.length - 1 && (
                        <span className="text-emerald-600" aria-hidden="true">→</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom expéditeur</label>
                <input
                  required
                  value={reqSenderName}
                  onChange={(e) => setReqSenderName(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tél. expéditeur</label>
                <input
                  required
                  value={reqSenderPhone}
                  onChange={(e) => setReqSenderPhone(e.target.value)}
                  placeholder="+261 34 ..."
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nom destinataire</label>
                <input
                  required
                  value={reqRecipientName}
                  onChange={(e) => setReqRecipientName(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tél. destinataire</label>
                <input
                  required
                  value={reqRecipientPhone}
                  onChange={(e) => setReqRecipientPhone(e.target.value)}
                  placeholder="+261 32 ..."
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Poids (kg)</label>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  required
                  value={reqWeight}
                  onChange={(e) => setReqWeight(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nombre de colis</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={reqCount}
                  onChange={(e) => setReqCount(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Description du contenu</label>
                <input
                  required
                  value={reqContent}
                  onChange={(e) => setReqContent(e.target.value)}
                  placeholder="Ex. Cartons vêtements, pièces détachées..."
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Paiement souhaité</label>
                <AdaptiveChoiceField
                  ariaLabel="Paiement souhaité"
                  value={reqPayMethod}
                  onChange={(v) => setReqPayMethod(v as PaymentMethod)}
                  options={paymentMethodOptions.map((m) => ({ value: m.value, label: m.label }))}
                  selectClassName="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Adresse de livraison ou point de retrait</label>
                <input
                  value={reqAddress}
                  onChange={(e) => setReqAddress(e.target.value)}
                  placeholder="Retrait agence ou quartier de livraison"
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg min-h-[42px]"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 min-h-[42px]">
                <input
                  type="checkbox"
                  checked={reqFragile}
                  onChange={(e) => setReqFragile(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700"
                />
                Colis fragile
              </label>

              {isDirectTransferMethod(reqPayMethod) && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <MobilePaymentInfoCard
                    accounts={paymentAccounts}
                    method={reqPayMethod}
                    agencyId={reqOriginId}
                    amountMGA={reqEstimatedPrice}
                  />
                </div>
              )}

              <div className="sm:col-span-2 lg:col-span-3 pt-2 border-t border-slate-100">
                <MultiPhotoUploader
                  label="Photos du colis (illimité, facultatif)"
                  existingPhotos={[]}
                  pendingPhotos={reqPendingPhotos}
                  removedExistingIds={[]}
                  onAddPending={(items) => setReqPendingPhotos((prev) => [...prev, ...items])}
                  onRemovePending={(tempId) =>
                    setReqPendingPhotos((prev) => prev.filter((p) => p.tempId !== tempId))
                  }
                  onToggleRemoveExisting={() => {}}
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-sm font-semibold text-slate-900 tabular-nums">
                Total estimé : <span className="font-mono">{formatMGA(reqEstimatedPrice)}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewRequest(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200 rounded-xl min-h-[42px]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submittingReq}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl min-h-[42px]"
                >
                  {submittingReq ? 'Enregistrement...' : 'Valider la demande'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Printable Parcel Movements Modal */}
      {printMovementsTarget && (
        <ParcelMovementsPrintModal
          trackingCode={printMovementsTarget.tracking.trackingCode}
          originLabel={printMovementsTarget.tracking.originCity}
          destinationLabel={printMovementsTarget.tracking.destinationCity}
          currentStatusLabel={printMovementsTarget.tracking.statusLabel}
          weightKg={printMovementsTarget.tracking.weightKg}
          parcel={myParcels.find((m) => m.trackingCode === printMovementsTarget.tracking.trackingCode)}
          movements={printMovementsTarget.events}
          onClose={() => setPrintMovementsTarget(null)}
        />
      )}
    </div>
  );
}
