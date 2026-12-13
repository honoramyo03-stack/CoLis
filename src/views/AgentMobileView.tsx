import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  FileText,
  Printer,
  QrCode,
  Search,
  Truck,
} from 'lucide-react';
import { AdaptiveChoiceField } from '../components/AdaptiveChoiceField';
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
  PAYMENT_STATUS_LABELS,
  ParcelStatus,
  PaymentStatus,
  ROLE_LABELS,
  ScanMethod,
  Vehicle,
  formatMGA,
  hasPermission,
  isStaffRole,
  resolveOptionLabel,
} from '../types/logistics';
import { compressImageFile } from '../utils/imageCompress';
import { navigateWithHistory, URL_SYNC_EVENT } from '../utils/historyNav';
import { buildParcelTransitRoute, resolveAgentNextAction } from '../utils/transitRoute';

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
  const [activeParcel, setActiveParcel] = useState<Parcel | null>(null);
  const [activeEvents, setActiveEvents] = useState<ParcelEvent[]>([]);
  const activeParcelCodeRef = useRef<string>('');
  activeParcelCodeRef.current = activeParcel?.trackingCode || '';
  const [scanMethod, setScanMethod] = useState<ScanMethod>('manual');
  const [labelParcel, setLabelParcel] = useState<Parcel | null>(null);
  const [printMovements, setPrintMovements] = useState<{
    parcel: Parcel;
    events: ParcelEvent[];
  } | null>(null);

  // Action sheet state
  const [selectedTransitStopId, setSelectedTransitStopId] = useState('');
  const [customTransitText, setCustomTransitText] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [deliveryPhoto, setDeliveryPhoto] = useState('');
  const [signatureData, setSignatureData] = useState('');
  const [paymentUpdate, setPaymentUpdate] = useState<PaymentStatus | ''>('');
  const [pinInput, setPinInput] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  const todayDateKey = useMemo(() => getTodayDateKey(), []);
  const staffAllowed =
    isStaffRole(effectiveRole, effectivePermissions) &&
    hasPermission(effectiveRole, 'agent_scan', catalogOptions, effectivePermissions);
  const canDeliverParcel = hasPermission(effectiveRole, 'deliver_parcel', catalogOptions, effectivePermissions);

  const loadOperationalData = async () => {
    if (!firebaseUser || !staffAllowed) return;
    setLoading(true);
    try {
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
    } catch (err) {
      console.error('Operational data load error:', err);
      pushNotification(
        'Connexion lente ou temporairement indisponible : impossible de charger la liste des colis. Réessayez ou recherchez un code directement.',
        'warning',
        true
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOperationalData();
  }, [firebaseUser, effectiveRole, staffAllowed, effectivePermissions]);

  const currentAgency = useMemo(
    () => agencies.find((a) => a.id === effectiveAgencyId) || agencies[0],
    [agencies, effectiveAgencyId]
  );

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
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    setScanMethod(method);
    const localMatch = parcels.find((p) => p.trackingCode === clean);
    const found = localMatch || (await fetchParcelByCode(clean));
    if (found) {
      setActiveParcel(found);
      setActiveEvents([]);
      const initialRoute = buildParcelTransitRoute(found, agencies, checkpoints, []);
      setSelectedTransitStopId(initialRoute.defaultStop?.id || '');
      setCustomTransitText('');
      setSelectedVehicleId(found.assignedVehicleId || '');
      setPaymentUpdate(found.paymentStatus);
      setDeliveryPhoto('');
      setSignatureData('');
      setActionNote('');
      setPinInput('');
      if (options?.syncHistory !== false) {
        navigateWithHistory({ params: { parcel: found.trackingCode } });
      }
      pushNotification(`Colis ${found.trackingCode} prêt pour pointage.`, 'info');
      void fetchParcelEvents(found.trackingCode)
        .then((evts) => {
          if (activeParcelCodeRef.current === found.trackingCode) {
            setActiveEvents(evts);
          }
        })
        .catch(() => undefined);
    } else {
      setActiveParcel(null);
      setActiveEvents([]);
      pushNotification(`Colis introuvable : ${clean}`, 'warning');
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

    setSavingUpdate(true);
    const veh = vehicles.find((v) => v.id === selectedVehicleId);
    const chosenPoint = resolvedTransit.target;
    try {
      await updateParcelCheckpoint(
        activeParcel,
        targetStatus,
        { id: chosenPoint.id, name: chosenPoint.name, city: chosenPoint.city },
        {
          uid: firebaseUser.uid,
          displayName: profile?.displayName || firebaseUser.displayName || 'Agent',
          role: effectiveRole,
          deviceInfo: profile?.lastDevice || 'Agent Mobile',
        },
        {
          scanMethod,
          note: actionNote || fallbackNote || PARCEL_STATUS_META[targetStatus].label,
          vehicleId: veh?.id ?? activeParcel.assignedVehicleId,
          vehiclePlate: veh?.plateNumber ?? activeParcel.assignedVehiclePlate,
          deliveryPhotoDataUrl: deliveryPhoto || undefined,
          recipientSignatureDataUrl: signatureData || undefined,
          paymentStatus: paymentUpdate || undefined,
        }
      );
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

        {/* Primary Mobile Scan Trigger + Search */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="lg:col-span-5 flex items-center justify-center gap-3 py-4 px-5 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white text-base font-bold rounded-2xl transition-all min-h-[56px]"
          >
            <QrCode className="w-6 h-6" />
            SCANNER UN COLIS
          </button>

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
      </section>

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

      {/* Agency Parcel Queue (1-tap selection) */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">File opérationnelle récente</h2>
          <span className="text-xs text-slate-500 tabular-nums">{parcels.length} colis</span>
        </div>
        {loading ? (
          <div className="p-6 text-sm text-slate-500">Chargement des colis...</div>
        ) : parcels.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">Aucun colis enregistré pour l&apos;instant.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {parcels.slice(0, 20).map((p) => {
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
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 shrink-0">Ouvrir</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {scannerOpen && (
        <QrScannerModal
          onDetected={(code, method) => {
            setScannerOpen(false);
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
