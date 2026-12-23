import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  CloudRain,
  Download,
  FileText,
  Fuel,
  Plus,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Star,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { AdminPaymentAccountsTab } from './AdminPaymentAccountsTab';
import {
  addVehicleExpense,
  deleteDeparture,
  deleteRoadAdvisory,
  deleteVehicleExpense,
  fetchCashHandovers,
  fetchDeliveryRatings,
  fetchDepartures,
  fetchFraudAlerts,
  fetchRoadAdvisories,
  fetchVehicleExpenses,
  resolveFraudAlert,
  reviewCashHandover,
  saveDeparture,
  saveRoadAdvisory,
  verifyMobileMoneyReference,
} from '../services/extensionsService';
import { createParcel, getTodayDateKey } from '../services/logisticsService';
import {
  subscribeCashHandovers,
  subscribeDeliveryRatings,
  subscribeDepartures,
  subscribeFraudAlerts,
  subscribePaymentAccounts,
  subscribeRoadAdvisories,
  subscribeVehicleExpenses,
} from '../services/realtimeService';
import {
  Agency,
  CashHandover,
  CashHandoverStatus,
  Customer,
  DEPARTURE_STATUS_META,
  DeliveryRating,
  DepartureStatus,
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  FRAUD_ALERT_LABELS,
  FraudAlert,
  Parcel,
  PaymentAccount,
  ROAD_STATUS_META,
  RoadAdvisory,
  RoadStatus,
  ScheduledDeparture,
  TransportMode,
  UserRole,
  Vehicle,
  VehicleExpense,
  formatMGA,
  parseToDate,
} from '../types/logistics';
import { downloadB2BInvoicePdf } from '../utils/pdfExport';

interface AdminExtensionsPanelProps {
  agencies: Agency[];
  vehicles: Vehicle[];
  parcels: Parcel[];
  customers: Customer[];
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  notify: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
  onRefreshParcels: () => Promise<void> | void;
}

type ExtTab = 'departures' | 'accounts' | 'finance' | 'cash' | 'sla' | 'fraud' | 'b2b';

const RN5_DEFAULT_SEGMENTS = [
  { fromCity: 'Antananarivo', toCity: 'Toamasina', label: 'RN2 Antananarivo — Toamasina' },
  { fromCity: 'Toamasina', toCity: 'Soanierana-Ivongo', label: 'RN5 Toamasina — Soanierana-Ivongo' },
  { fromCity: 'Soanierana-Ivongo', toCity: 'Mananara Nord', label: 'RN5 Soanierana-Ivongo — Mananara Nord (bacs)' },
];

export function AdminExtensionsPanel({
  agencies,
  vehicles,
  parcels,
  customers,
  actorUid,
  actorName,
  actorRole,
  notify,
  onRefreshParcels,
}: AdminExtensionsPanelProps) {
  const [tab, setTab] = useState<ExtTab>('departures');
  const [loading, setLoading] = useState(false);

  const [departures, setDepartures] = useState<ScheduledDeparture[]>([]);
  const [advisories, setAdvisories] = useState<RoadAdvisory[]>([]);
  const [expenses, setExpenses] = useState<VehicleExpense[]>([]);
  const [handovers, setHandovers] = useState<CashHandover[]>([]);
  const [fraudAlerts, setFraudAlerts] = useState<FraudAlert[]>([]);
  const [ratings, setRatings] = useState<DeliveryRating[]>([]);
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccount[]>([]);

  // Departure form
  const [depOriginId, setDepOriginId] = useState('');
  const [depDestId, setDepDestId] = useState('');
  const [depDate, setDepDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [depTime, setDepTime] = useState('06:00');
  const [depCutoff, setDepCutoff] = useState('05:00');
  const [depHours, setDepHours] = useState(24);
  const [depVehicleId, setDepVehicleId] = useState('');
  const [depCapacityKg, setDepCapacityKg] = useState(1500);
  const [depMode, setDepMode] = useState<TransportMode>('standard');
  const [depStatus, setDepStatus] = useState<DepartureStatus>('planifie');
  const [depNote, setDepNote] = useState('');
  const [savingDep, setSavingDep] = useState(false);

  // Road advisory form
  const [advSegment, setAdvSegment] = useState(RN5_DEFAULT_SEGMENTS[2].label);
  const [advFrom, setAdvFrom] = useState(RN5_DEFAULT_SEGMENTS[2].fromCity);
  const [advTo, setAdvTo] = useState(RN5_DEFAULT_SEGMENTS[2].toCity);
  const [advStatus, setAdvStatus] = useState<RoadStatus>('fluide');
  const [advDelay, setAdvDelay] = useState(0);
  const [advWeather, setAdvWeather] = useState('');
  const [advMessage, setAdvMessage] = useState('');
  const [savingAdv, setSavingAdv] = useState(false);

  // Expense form
  const [expVehicleId, setExpVehicleId] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('carburant');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expDesc, setExpDesc] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  // Cash review note draft
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  // Fraud note draft
  const [fraudNotes, setFraudNotes] = useState<Record<string, string>>({});

  // B2B CSV & Invoice & Mobile Money verify
  const [importingCsv, setImportingCsv] = useState(false);
  const [invoiceMonth, setInvoiceMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [mmCode, setMmCode] = useState('');
  const [mmOp, setMmOp] = useState<'mvola' | 'orange_money' | 'airtel_money'>('mvola');
  const [mmRef, setMmRef] = useState('');
  const [mmResult, setMmResult] = useState<{ status: string; merchantConfigured: boolean; message: string } | null>(null);
  const [mmChecking, setMmChecking] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [deps, advs, exps, csh, frd, rats] = await Promise.all([
        fetchDepartures().catch(() => [] as ScheduledDeparture[]),
        fetchRoadAdvisories().catch(() => [] as RoadAdvisory[]),
        fetchVehicleExpenses().catch(() => [] as VehicleExpense[]),
        fetchCashHandovers(true, actorUid).catch(() => [] as CashHandover[]),
        fetchFraudAlerts().catch(() => [] as FraudAlert[]),
        fetchDeliveryRatings(true, actorUid).catch(() => [] as DeliveryRating[]),
      ]);
      setDepartures(deps);
      setAdvisories(advs);
      setExpenses(exps);
      setHandovers(csh);
      setFraudAlerts(frd);
      setRatings(rats);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!actorUid) return;
    const unsubs = [
      subscribeDepartures(setDepartures),
      subscribeRoadAdvisories(setAdvisories),
      subscribeVehicleExpenses(setExpenses),
      subscribeCashHandovers(setHandovers),
      subscribeFraudAlerts(setFraudAlerts),
      subscribeDeliveryRatings(setRatings),
      subscribePaymentAccounts(setPaymentAccounts),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [actorUid]);

  useEffect(() => {
    if (!depOriginId && agencies.length > 0) {
      setDepOriginId(agencies[0].id);
    }
    if (!depDestId && agencies.length > 1) {
      setDepDestId(agencies[agencies.length - 1].id);
    }
  }, [agencies, depOriginId, depDestId]);

  const handleCreateDeparture = async (e: React.FormEvent) => {
    e.preventDefault();
    const orig = agencies.find((a) => a.id === depOriginId) || agencies[0];
    const dest = agencies.find((a) => a.id === depDestId) || agencies[1] || agencies[0];
    if (!orig || !dest) {
      notify('Créez au moins une agence avant de planifier un départ.', 'warning');
      return;
    }
    const veh = vehicles.find((v) => v.id === depVehicleId);
    setSavingDep(true);
    try {
      const created = await saveDeparture(
        {
          id: '',
          code: `DEP-${depDate.replace(/-/g, '').slice(2)}-${depTime.replace(':', '')}`,
          originAgencyId: orig.id,
          originAgencyName: orig.name,
          originCity: orig.city,
          destinationAgencyId: dest.id,
          destinationAgencyName: dest.name,
          destinationCity: dest.city,
          departureDate: depDate,
          departureTime: depTime,
          cutoffTime: depCutoff,
          estimatedDurationHours: depHours,
          vehicleId: veh?.id || '',
          vehiclePlate: veh?.plateNumber || '',
          vehicleLabel: veh ? `${veh.type} · ${veh.driverName || ''}`.trim() : '',
          capacityKg: Math.max(10, Number(depCapacityKg || 500)),
          bookedKg: 0,
          bookedParcels: 0,
          transportMode: depMode,
          status: depStatus,
          publicNote: depNote,
        },
        true
      );
      setDepartures((prev) =>
        prev.some((d) => d.id === created.id)
          ? prev.map((d) => (d.id === created.id ? created : d))
          : [...prev, created]
      );
      setDepNote('');
      notify('Départ publié sur l’espace public.', 'success');
    } catch {
      notify('Impossible de créer ce départ.', 'warning');
    } finally {
      setSavingDep(false);
    }
  };

  const handleUpdateDepartureStatus = async (dep: ScheduledDeparture, nextStatus: DepartureStatus) => {
    try {
      const saved = await saveDeparture({ ...dep, status: nextStatus }, false);
      setDepartures((prev) => prev.map((d) => (d.id === dep.id ? saved : d)));
      notify(`Départ ${dep.originCity} → ${dep.destinationCity} : ${DEPARTURE_STATUS_META[nextStatus].label}`);
    } catch {
      notify('Erreur de mise à jour du départ.', 'warning');
    }
  };

  const handleDeleteDeparture = async (id: string) => {
    try {
      await deleteDeparture(id);
      setDepartures((prev) => prev.filter((d) => d.id !== id));
      notify('Départ supprimé.', 'info');
    } catch {
      notify('Impossible de supprimer ce départ.', 'warning');
    }
  };

  const handleSaveAdvisory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advSegment.trim()) return;
    setSavingAdv(true);
    try {
      const slug = `${advFrom}-${advTo}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      await saveRoadAdvisory({
        id: `RD-${slug}`,
        segmentLabel: advSegment,
        fromCity: advFrom,
        toCity: advTo,
        status: advStatus,
        extraDelayHours: Math.max(0, Number(advDelay || 0)),
        weatherNote: advWeather,
        message: advMessage,
        updatedByName: actorName,
      });
      setAdvMessage('');
      setAdvWeather('');
      notify('Bulletin route RN5 publié sur l’espace public.', 'success');
    } catch {
      notify('Impossible de publier le bulletin route.', 'warning');
    } finally {
      setSavingAdv(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const veh = vehicles.find((v) => v.id === expVehicleId) || vehicles[0];
    const amount = Math.round(Number(expAmount));
    if (!veh || !Number.isFinite(amount) || amount <= 0) {
      notify('Sélectionnez un véhicule et saisissez un montant valide.', 'warning');
      return;
    }
    setSavingExp(true);
    try {
      const created = await addVehicleExpense({
        vehicleId: veh.id,
        vehiclePlate: veh.plateNumber,
        category: expCategory,
        amountMGA: amount,
        description: expDesc,
        expenseDate: expDate,
        createdByUid: actorUid,
        createdByName: actorName,
      });
      setExpenses((prev) =>
        prev.some((x) => x.id === created.id)
          ? prev.map((x) => (x.id === created.id ? created : x))
          : [created, ...prev]
      );
      setExpAmount('');
      setExpDesc('');
      notify(`Dépense de ${formatMGA(amount)} ajoutée sur ${veh.plateNumber}.`, 'success');
    } catch {
      notify("Impossible d'enregistrer la dépense.", 'warning');
    } finally {
      setSavingExp(false);
    }
  };

  const profitabilityRows = useMemo(() => {
    const revByVehicle = new Map<string, { revenue: number; count: number }>();
    for (const p of parcels) {
      if (p.isArchived || p.status === 'annule' || !p.assignedVehicleId) continue;
      const cur = revByVehicle.get(p.assignedVehicleId) || { revenue: 0, count: 0 };
      cur.revenue += p.priceMGA || 0;
      cur.count += 1;
      revByVehicle.set(p.assignedVehicleId, cur);
    }
    const expByVehicle = new Map<string, number>();
    for (const ex of expenses) {
      expByVehicle.set(ex.vehicleId, (expByVehicle.get(ex.vehicleId) || 0) + (ex.amountMGA || 0));
    }
    return vehicles.map((v) => {
      const rev = revByVehicle.get(v.id)?.revenue || 0;
      const count = revByVehicle.get(v.id)?.count || 0;
      const cost = expByVehicle.get(v.id) || 0;
      return { vehicle: v, revenue: rev, count, expenses: cost, net: rev - cost };
    });
  }, [vehicles, parcels, expenses]);

  const interAgencyMatrix = useMemo(() => {
    const map = new Map<string, { from: string; to: string; parcels: number; totalMGA: number; collectedDestMGA: number }>();
    for (const p of parcels) {
      if (p.isArchived || p.status === 'annule') continue;
      const key = `${p.originAgencyName}__${p.destinationAgencyName}`;
      const cur = map.get(key) || {
        from: p.originAgencyName,
        to: p.destinationAgencyName,
        parcels: 0,
        totalMGA: 0,
        collectedDestMGA: 0,
      };
      cur.parcels += 1;
      cur.totalMGA += p.priceMGA || 0;
      if (p.paymentMethod === 'paiement_destination' || p.paymentStatus === 'non_paye') {
        cur.collectedDestMGA += p.priceMGA || 0;
      }
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.totalMGA - a.totalMGA);
  }, [parcels]);

  const slaMetrics = useMemo(() => {
    const active = parcels.filter((p) => !p.isArchived && p.status !== 'annule');
    const delivered = active.filter((p) => p.status === 'livre');
    let totalHours = 0;
    let countedDuration = 0;
    let onTime = 0;
    const byAgent = new Map<string, number>();

    for (const p of active) {
      const name = p.assignedAgentName || 'Inconnu';
      byAgent.set(name, (byAgent.get(name) || 0) + 1);
    }

    for (const p of delivered) {
      const start = parseToDate(p.createdAt);
      const end = parseToDate(p.updatedAt);
      if (start && end && end.getTime() > start.getTime()) {
        const hrs = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
        totalHours += hrs;
        countedDuration += 1;
        if (hrs <= 48) onTime += 1;
      }
    }

    const avgRating =
      ratings.length > 0
        ? ratings.reduce((acc, r) => acc + (r.stars || 0), 0) / ratings.length
        : 0;

    return {
      totalActive: active.length,
      deliveredCount: delivered.length,
      deliveryRate: active.length ? Math.round((delivered.length / active.length) * 100) : 0,
      avgTransitHours: countedDuration ? Math.round(totalHours / countedDuration) : 0,
      onTimeRate: countedDuration ? Math.round((onTime / countedDuration) * 100) : 0,
      avgRating,
      topAgents: Array.from(byAgent.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6),
    };
  }, [parcels, ratings]);

  const b2bCustomers = useMemo(
    () => customers.filter((c) => c.isB2B || (c.b2bDiscountPercent && c.b2bDiscountPercent > 0)),
    [customers]
  );

  const handleDownloadCsvTemplate = () => {
    const csv = [
      'expediteur_nom;expediteur_tel;destinataire_nom;destinataire_tel;ville_depart;ville_destination;contenu;poids_kg;nb_pieces;prix_mga;mode_transport',
      'Boutique Tana;0340000001;Client Mananara;0330000002;Antananarivo;Mananara Nord;Carton marchandises;5;2;25000;standard',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `modele-import-b2b-${getTodayDateKey()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (agencies.length < 1) {
      notify('Aucune agence configurée pour importer les colis.', 'warning');
      return;
    }
    setImportingCsv(true);
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const dataRows = lines.slice(1);
      let ok = 0;
      let failed = 0;
      for (const row of dataRows.slice(0, 50)) {
        const cols = row.split(/[;,]/).map((c) => c.trim());
        const [
          senderName,
          senderPhone,
          recipientName,
          recipientPhone,
          originCity,
          destCity,
          content,
          weightStr,
          countStr,
          priceStr,
          modeStr,
        ] = cols;
        if (!senderName || !recipientName) {
          failed += 1;
          continue;
        }
        const orig =
          agencies.find((a) => a.city.toLowerCase().includes((originCity || '').toLowerCase())) || agencies[0];
        const dest =
          agencies.find((a) => a.city.toLowerCase().includes((destCity || '').toLowerCase())) ||
          agencies[agencies.length - 1];
        try {
          await createParcel(
            {
              originAgency: orig,
              destinationAgency: dest,
              senderName,
              senderPhone: senderPhone || '',
              recipientName,
              recipientPhone: recipientPhone || '',
              deliveryAddress: dest.city,
              pickupPoint: dest.name,
              contentDescription: content || 'Colis B2B',
              parcelCount: Math.max(1, Number(countStr) || 1),
              weightKg: Math.max(0.5, Number(weightStr) || 1),
              dimensions: '',
              declaredValueMGA: 0,
              fragile: false,
              transportMode: (modeStr === 'express' || modeStr === 'fret' ? modeStr : 'standard') as TransportMode,
              priceMGA: Math.max(0, Number(priceStr) || 10000),
              paymentMethod: 'especes',
              paymentStatus: 'non_paye',
            },
            { uid: actorUid, displayName: actorName, role: actorRole }
          );
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      notify(`Import CSV terminé : ${ok} colis créé(s)${failed ? `, ${failed} ignoré(s)` : ''}.`, ok > 0 ? 'success' : 'warning');
      await onRefreshParcels();
    } finally {
      setImportingCsv(false);
      e.target.value = '';
    }
  };

  const handleGenerateB2BInvoice = (cust: Customer) => {
    const monthParcels = parcels.filter((p) => {
      if (p.isArchived || p.status === 'annule') return false;
      const phoneMatch = cust.phone && p.senderPhone.replace(/\D/g, '').endsWith(cust.phone.replace(/\D/g, '').slice(-8));
      const nameMatch = cust.fullName && p.senderName.toLowerCase().includes(cust.fullName.toLowerCase());
      if (!phoneMatch && !nameMatch) return false;
      const d = parseToDate(p.createdAt);
      if (!d) return true;
      return d.toISOString().slice(0, 7) === invoiceMonth;
    });
    if (monthParcels.length === 0) {
      notify(`Aucun colis trouvé pour ${cust.companyName || cust.fullName} sur ${invoiceMonth}.`, 'warning');
      return;
    }
    downloadB2BInvoicePdf({
      invoiceNumber: `B2B-${invoiceMonth.replace('-', '')}-${cust.id.slice(-4).toUpperCase()}`,
      monthLabel: invoiceMonth,
      companyName: cust.companyName || cust.fullName,
      contactName: cust.fullName,
      contactPhone: cust.phone,
      nifStat: cust.nifStat,
      discountPercent: cust.b2bDiscountPercent || 0,
      parcels: monthParcels,
      paymentAccounts,
    });
    notify(`Facture PDF générée (${monthParcels.length} colis).`, 'success');
  };

  const handleVerifyMobileMoney = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mmCode.trim() || !mmRef.trim()) {
      notify('Renseignez le code colis et la référence transaction.', 'warning');
      return;
    }
    setMmChecking(true);
    try {
      const res = await verifyMobileMoneyReference({
        trackingCode: mmCode.trim().toUpperCase(),
        operator: mmOp,
        reference: mmRef.trim(),
      });
      setMmResult(res);
    } finally {
      setMmChecking(false);
    }
  };

  const openFraudCount = fraudAlerts.filter((a) => a.status !== 'resolu').length;
  const pendingCashCount = handovers.filter((h) => h.status === 'soumis').length;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Exploitation RN5, Finances & Espace Pro</h2>
          <p className="text-xs text-slate-500">
            Départs publiés sur l&apos;espace public, état de la RN5, rentabilité flotte, caisses, SLA, anti-fraude et B2B.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl min-h-[38px] self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1.5 rounded-2xl">
        {(
          [
            { id: 'departures', label: 'Départs & Route RN5', icon: <Calendar className="w-3.5 h-3.5" /> },
            {
              id: 'accounts',
              label: `Comptes paiement${paymentAccounts.length ? ` (${paymentAccounts.length})` : ''}`,
              icon: <Wallet className="w-3.5 h-3.5" />,
            },
            { id: 'finance', label: 'Dépenses & Rentabilité', icon: <Fuel className="w-3.5 h-3.5" /> },
            {
              id: 'cash',
              label: `Caisses & Inter-agences${pendingCashCount ? ` (${pendingCashCount})` : ''}`,
              icon: <Banknote className="w-3.5 h-3.5" />,
            },
            { id: 'sla', label: 'SLA & Avis clients', icon: <BarChart3 className="w-3.5 h-3.5" /> },
            {
              id: 'fraud',
              label: `Anti-fraude${openFraudCount ? ` (${openFraudCount})` : ''}`,
              icon: <ShieldAlert className="w-3.5 h-3.5" />,
            },
            { id: 'b2b', label: 'B2B & Mobile Money', icon: <Briefcase className="w-3.5 h-3.5" /> },
          ] as Array<{ id: ExtTab; label: string; icon: React.ReactNode }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors min-h-[38px] ${
              tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. DEPARTURES & RN5 ROAD ADVISORY */}
      {tab === 'departures' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 space-y-5">
            <form onSubmit={(e) => void handleCreateDeparture(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-700" />
                Planifier un départ (affiché publiquement)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Agence départ</label>
                  <select
                    value={depOriginId}
                    onChange={(e) => setDepOriginId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.city} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Destination</label>
                  <select
                    value={depDestId}
                    onChange={(e) => setDepDestId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.city} — {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={depDate}
                    onChange={(e) => setDepDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Heure départ</label>
                    <input
                      type="time"
                      value={depTime}
                      onChange={(e) => setDepTime(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Clôture dépôt</label>
                    <input
                      type="time"
                      value={depCutoff}
                      onChange={(e) => setDepCutoff(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Véhicule</label>
                  <select
                    value={depVehicleId}
                    onChange={(e) => setDepVehicleId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    <option value="">Non affecté</option>
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plateNumber} — {v.driverName || v.type}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Capacité (kg)</label>
                    <input
                      type="number"
                      min={10}
                      value={depCapacityKg}
                      onChange={(e) => setDepCapacityKg(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Durée est. (h)</label>
                    <input
                      type="number"
                      min={1}
                      value={depHours}
                      onChange={(e) => setDepHours(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Mode</label>
                  <select
                    value={depMode}
                    onChange={(e) => setDepMode(e.target.value as TransportMode)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    <option value="standard">Standard</option>
                    <option value="express">Express</option>
                    <option value="fret">Fret lourd</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Statut public</label>
                  <select
                    value={depStatus}
                    onChange={(e) => setDepStatus(e.target.value as DepartureStatus)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    {Object.entries(DEPARTURE_STATUS_META).map(([k, m]) => (
                      <option key={k} value={k}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Note publique (optionnel)</label>
                  <input
                    type="text"
                    value={depNote}
                    onChange={(e) => setDepNote(e.target.value)}
                    placeholder="Ex. Dernier dépôt 30 min avant le bac..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingDep}
                className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl min-h-[42px]"
              >
                {savingDep ? 'Publication...' : 'Publier ce départ'}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Départs programmés ({departures.length})</h3>
              {departures.length === 0 ? (
                <p className="text-xs text-slate-500">Aucun départ planifié pour le moment.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {departures.map((d) => (
                    <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-bold text-slate-900">
                          {d.originCity} → {d.destinationCity}{' '}
                          <span className="font-mono text-slate-500">
                            ({d.departureDate} · {d.departureTime})
                          </span>
                        </div>
                        <div className="text-slate-600">
                          {d.vehiclePlate || 'Véhicule à affecter'} · {d.bookedKg}/{d.capacityKg} kg ({d.bookedParcels} colis)
                          {d.cutoffTime ? ` · Clôture ${d.cutoffTime}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={d.status}
                          onChange={(e) => void handleUpdateDepartureStatus(d, e.target.value as DepartureStatus)}
                          className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs"
                        >
                          {Object.entries(DEPARTURE_STATUS_META).map(([k, m]) => (
                            <option key={k} value={k}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDeparture(d.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                          title="Supprimer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* RN5 Road Advisory */}
          <div className="xl:col-span-5 space-y-5">
            <form onSubmit={(e) => void handleSaveAdvisory(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CloudRain className="w-4 h-4 text-amber-600" />
                Bulletin route & météo RN5
              </h3>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tronçon</label>
                  <select
                    value={advSegment}
                    onChange={(e) => {
                      const seg = RN5_DEFAULT_SEGMENTS.find((s) => s.label === e.target.value);
                      setAdvSegment(e.target.value);
                      if (seg) {
                        setAdvFrom(seg.fromCity);
                        setAdvTo(seg.toCity);
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  >
                    {RN5_DEFAULT_SEGMENTS.map((s) => (
                      <option key={s.label} value={s.label}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">État route</label>
                    <select
                      value={advStatus}
                      onChange={(e) => setAdvStatus(e.target.value as RoadStatus)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    >
                      {Object.entries(ROAD_STATUS_META).map(([k, m]) => (
                        <option key={k} value={k}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Retard est. (+h)</label>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={advDelay}
                      onChange={(e) => setAdvDelay(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Météo / Bac</label>
                  <input
                    type="text"
                    value={advWeather}
                    onChange={(e) => setAdvWeather(e.target.value)}
                    placeholder="Ex. Fortes pluies, crue Simianona..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Message public</label>
                  <textarea
                    rows={2}
                    value={advMessage}
                    onChange={(e) => setAdvMessage(e.target.value)}
                    placeholder="Information affichée en bandeau sur l'espace public"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingAdv}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl min-h-[42px]"
              >
                {savingAdv ? 'Publication...' : 'Mettre à jour le bulletin'}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Alertes publiées ({advisories.length})</h3>
              {advisories.length === 0 ? (
                <p className="text-xs text-slate-500">Aucun bulletin actif (axe supposé fluide).</p>
              ) : (
                <div className="space-y-2">
                  {advisories.map((a) => (
                    <div key={a.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-start justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold text-slate-900">{a.segmentLabel}</div>
                        <div className="text-slate-600">
                          {ROAD_STATUS_META[a.status].label}
                          {a.extraDelayHours > 0 ? ` · +${a.extraDelayHours}h` : ''}
                        </div>
                        {a.message && <p className="text-slate-700 mt-1">{a.message}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void deleteRoadAdvisory(a.id).then(() => {
                            setAdvisories((prev) => prev.filter((x) => x.id !== a.id));
                            notify('Bulletin supprimé.', 'info');
                          });
                        }}
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. EXPENSES & PROFITABILITY */}
      {tab === 'finance' && (
        <div className="space-y-5">
          <form onSubmit={(e) => void handleAddExpense(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Ajouter une dépense véhicule / trajet</h3>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
              <select
                value={expVehicleId}
                onChange={(e) => setExpVehicleId(e.target.value)}
                className="sm:col-span-3 px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} ({v.driverName || v.type})
                  </option>
                ))}
              </select>
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              >
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={100}
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="Montant Ar"
                className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
              <input
                type="date"
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
              <input
                type="text"
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="Détail"
                className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
              <button
                type="submit"
                disabled={savingExp || vehicles.length === 0}
                className="sm:col-span-1 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl min-h-[40px]"
              >
                +
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Rentabilité nette par véhicule</h3>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Véhicule</th>
                  <th className="py-2 pr-3">Colis</th>
                  <th className="py-2 pr-3 text-right">Recettes</th>
                  <th className="py-2 pr-3 text-right">Dépenses</th>
                  <th className="py-2 text-right">Marge nette</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {profitabilityRows.map((row) => (
                  <tr key={row.vehicle.id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {row.vehicle.plateNumber}{' '}
                      <span className="font-normal text-slate-500">{row.vehicle.driverName}</span>
                    </td>
                    <td className="py-2.5 pr-3">{row.count}</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-700 font-semibold">{formatMGA(row.revenue)}</td>
                    <td className="py-2.5 pr-3 text-right text-rose-700">{formatMGA(row.expenses)}</td>
                    <td className={`py-2.5 text-right font-bold ${row.net >= 0 ? 'text-emerald-800' : 'text-rose-700'}`}>
                      {formatMGA(row.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Journal des dépenses ({expenses.length})</h3>
            {expenses.length === 0 ? (
              <p className="text-xs text-slate-500">Aucune dépense enregistrée.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {expenses.slice(0, 30).map((ex) => (
                  <div key={ex.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-slate-900">{ex.vehiclePlate}</span> ·{' '}
                      {EXPENSE_CATEGORY_LABELS[ex.category]} · {ex.expenseDate}
                      {ex.description ? ` — ${ex.description}` : ''}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                      <span className="font-semibold text-rose-700">{formatMGA(ex.amountMGA)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void deleteVehicleExpense(ex.id).then(() => {
                            setExpenses((prev) => prev.filter((x) => x.id !== ex.id));
                          });
                        }}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. CASH HANDOVERS & INTER-AGENCY MATRIX */}
      {tab === 'cash' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Remises de caisse agents ({handovers.length})</h3>
            {handovers.length === 0 ? (
              <p className="text-xs text-slate-500">Aucune remise de caisse soumise.</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {handovers.map((h) => (
                  <div key={h.id} className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {h.agencyName} · {h.agentName} ({h.dateKey})
                      </div>
                      <div className="tabular-nums text-slate-600">
                        Attendu : {formatMGA(h.expectedAmountMGA)} · Déclaré : {formatMGA(h.declaredAmountMGA)} · Écart :{' '}
                        <span className={h.discrepancyMGA === 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-bold'}>
                          {h.discrepancyMGA > 0 ? '+' : ''}
                          {formatMGA(h.discrepancyMGA)}
                        </span>
                      </div>
                      {h.note && <div className="text-slate-500">{h.note}</div>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <input
                        type="text"
                        placeholder="Note de validation..."
                        value={reviewNotes[h.id] ?? ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [h.id]: e.target.value }))}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs w-44"
                      />
                      {(['valide', 'ecart_signale'] as CashHandoverStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            void reviewCashHandover(
                              h,
                              st,
                              { uid: actorUid, displayName: actorName },
                              reviewNotes[h.id] || ''
                            ).then(() => {
                              setHandovers((prev) => prev.map((x) => (x.id === h.id ? { ...x, status: st } : x)));
                              notify(`Remise de caisse marquée : ${st === 'valide' ? 'Validée' : 'Écart signalé'}`);
                            });
                          }}
                          className={`px-3 py-1.5 rounded-lg font-semibold ${
                            h.status === st
                              ? st === 'valide'
                                ? 'bg-emerald-700 text-white'
                                : 'bg-rose-700 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {st === 'valide' ? 'Valider' : 'Signaler écart'}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Matrice de compensation inter-agences</h3>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Origine → Destination</th>
                  <th className="py-2 pr-3">Colis</th>
                  <th className="py-2 pr-3 text-right">Volume total</th>
                  <th className="py-2 text-right">Encaissé à destination</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {interAgencyMatrix.map((row) => (
                  <tr key={`${row.from}-${row.to}`}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">
                      {row.from} → {row.to}
                    </td>
                    <td className="py-2.5 pr-3">{row.parcels}</td>
                    <td className="py-2.5 pr-3 text-right">{formatMGA(row.totalMGA)}</td>
                    <td className="py-2.5 text-right font-semibold text-amber-800">{formatMGA(row.collectedDestMGA)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. SLA & RATINGS */}
      {tab === 'sla' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Taux de livraison</div>
              <div className="text-2xl font-bold font-mono text-emerald-700 mt-1">{slaMetrics.deliveryRate}%</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{slaMetrics.deliveredCount} / {slaMetrics.totalActive} colis</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Délai moyen transit</div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-1">{slaMetrics.avgTransitHours} h</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Livré ≤ 48h : {slaMetrics.onTimeRate}%</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Satisfaction clients</div>
              <div className="text-2xl font-bold font-mono text-amber-600 mt-1 flex items-center gap-1">
                {slaMetrics.avgRating ? slaMetrics.avgRating.toFixed(1) : '—'}
                <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{ratings.length} avis reçus</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">Flotte active</div>
              <div className="text-2xl font-bold font-mono text-slate-900 mt-1">{vehicles.filter((v) => v.isActive !== false).length}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{departures.length} départs publiés</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">Volume traité par agent</h3>
              {slaMetrics.topAgents.map(([name, count]) => (
                <div key={name} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0">
                  <span className="font-medium text-slate-800">{name}</span>
                  <span className="font-mono font-bold text-emerald-700">{count} colis</span>
                </div>
              ))}
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">Derniers avis clients</h3>
              {ratings.length === 0 ? (
                <p className="text-xs text-slate-500">Aucun avis enregistré pour le moment.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {ratings.slice(0, 12).map((r) => (
                    <div key={r.id} className="py-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-slate-900">{r.trackingCode}</span>
                        <span className="text-amber-500 font-bold">{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span>
                      </div>
                      {r.comment && <p className="text-slate-600 mt-0.5">{r.comment}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. ANTI-FRAUD ALERTS */}
      {tab === 'fraud' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            Alertes de contrôle & anti-fraude ({fraudAlerts.length})
          </h3>
          {fraudAlerts.length === 0 ? (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              Aucune anomalie détectée (écarts de caisse, contournements code retrait, annulations de colis payés).
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {fraudAlerts.map((a) => (
                <div key={a.id} className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          a.severity === 'high'
                            ? 'bg-rose-100 text-rose-800'
                            : a.severity === 'medium'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {FRAUD_ALERT_LABELS[a.type]}
                      </span>
                      <span className="font-mono font-bold text-slate-900">{a.targetCode}</span>
                      <span className="text-slate-500">· {a.status}</span>
                    </div>
                    <p className="text-slate-700">{a.description}</p>
                    {a.resolutionNote && <p className="text-emerald-800">Note : {a.resolutionNote}</p>}
                  </div>
                  {a.status !== 'resolu' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <input
                        type="text"
                        placeholder="Justification / action..."
                        value={fraudNotes[a.id] ?? ''}
                        onChange={(e) => setFraudNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs w-44"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          void resolveFraudAlert(a.id, 'en_examen', fraudNotes[a.id] || 'En cours de vérification').then(() => {
                            setFraudAlerts((prev) => prev.map((x) => (x.id === a.id ? { ...x, status: 'en_examen' } : x)));
                          });
                        }}
                        className="px-2.5 py-1.5 bg-amber-100 text-amber-900 font-semibold rounded-lg"
                      >
                        Examiner
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void resolveFraudAlert(a.id, 'resolu', fraudNotes[a.id] || 'Vérifié et clôturé').then(() => {
                            setFraudAlerts((prev) => prev.map((x) => (x.id === a.id ? { ...x, status: 'resolu' } : x)));
                            notify('Alerte clôturée.', 'success');
                          });
                        }}
                        className="px-2.5 py-1.5 bg-emerald-700 text-white font-semibold rounded-lg"
                      >
                        Résoudre
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. B2B & MOBILE MONEY VERIFICATION */}
      {tab === 'b2b' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Import groupé CSV (expéditions B2B)</h3>
              <p className="text-xs text-slate-600">
                Importez jusqu&apos;à 50 colis en une fois depuis Excel/CSV (séparateur point-virgule ou virgule).
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCsvTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl min-h-[40px]"
                >
                  <Download className="w-4 h-4" />
                  Télécharger modèle CSV
                </button>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl min-h-[40px] cursor-pointer">
                  <Upload className="w-4 h-4" />
                  {importingCsv ? 'Import en cours...' : 'Importer un fichier CSV'}
                  <input type="file" accept=".csv,text/csv" onChange={(e) => void handleCsvUpload(e)} className="hidden" disabled={importingCsv} />
                </label>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">Clients Pro / B2B & facturation mensuelle</h3>
                <input
                  type="month"
                  value={invoiceMonth}
                  onChange={(e) => setInvoiceMonth(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              {b2bCustomers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aucun client marqué B2B. Activez l&apos;option B2B / remise sur un compte client pour générer sa facture mensuelle consolidée.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {b2bCustomers.map((c) => (
                    <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{c.companyName || c.fullName}</div>
                        <div className="text-slate-600">
                          {c.phone} · Remise : {c.b2bDiscountPercent || 0}%{c.nifStat ? ` · NIF ${c.nifStat}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleGenerateB2BInvoice(c)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white font-semibold rounded-lg"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Facture PDF
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="xl:col-span-5">
            <form onSubmit={(e) => void handleVerifyMobileMoney(e)} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-700" />
                Vérification référence Mobile Money
              </h3>
              <p className="text-slate-600">
                Pré-connecté à l&apos;API serveur pour MVola, Orange Money et Airtel Money. La confirmation bancaire temps réel s&apos;active dès que les clés marchand opérateur sont configurées côté serveur.
              </p>
              <input
                type="text"
                value={mmCode}
                onChange={(e) => setMmCode(e.target.value)}
                placeholder="Code colis (ex. 261223-0001)"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
              <select
                value={mmOp}
                onChange={(e) => setMmOp(e.target.value as 'mvola' | 'orange_money' | 'airtel_money')}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              >
                <option value="mvola">MVola (Telma)</option>
                <option value="orange_money">Orange Money</option>
                <option value="airtel_money">Airtel Money</option>
              </select>
              <input
                type="text"
                value={mmRef}
                onChange={(e) => setMmRef(e.target.value)}
                placeholder="ID / Référence transaction"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
              <button
                type="submit"
                disabled={mmChecking}
                className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl min-h-[42px]"
              >
                {mmChecking ? 'Vérification...' : 'Vérifier la référence'}
              </button>
              {mmResult && (
                <div className={`p-3 rounded-xl border ${mmResult.merchantConfigured ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                  <div className="font-bold">Statut : {mmResult.status}</div>
                  <p className="mt-0.5">{mmResult.message}</p>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ACCOUNTS: COMPANY MOBILE MONEY & BANK RECEIVING ACCOUNTS */}
      {tab === 'accounts' && (
        <AdminPaymentAccountsTab
          accounts={paymentAccounts}
          agencies={agencies}
          notify={notify}
        />
      )}
    </div>
  );
}
