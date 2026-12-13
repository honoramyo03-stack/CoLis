import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  FileText,
  PackagePlus,
  Plus,
  QrCode,
  Trash2,
  Truck,
  WifiOff,
} from 'lucide-react';
import {
  Agency,
  Checkpoint,
  PARCEL_STATUS_META,
  Parcel,
  ParcelStatus,
  ScanMethod,
  UserRole,
  Vehicle,
} from '../types/logistics';
import { fetchParcelByCode, updateParcelCheckpoint } from '../services/logisticsService';
import {
  enqueueOfflineCheckpointAction,
  isLikelyNetworkOfflineError,
  readOfflineCache,
} from '../utils/offlineQueue';
import { buildMergedCorridorStops, stripAgencyPrefix } from '../utils/transitRoute';
import { downloadVehicleManifestPdf } from '../utils/pdfExport';
import { QrScannerModal } from './QrScannerModal';

interface BatchManifestPanelProps {
  agencies: Agency[];
  checkpoints: Checkpoint[];
  vehicles: Vehicle[];
  parcels: Parcel[];
  currentAgency?: Agency;
  actor: {
    uid: string;
    displayName: string;
    role: UserRole;
    deviceInfo?: string;
  };
  isOnline: boolean;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning') => void;
  onCompleted: () => Promise<void>;
}

const BATCH_ACTIONS: Array<{ value: ParcelStatus; label: string }> = [
  { value: 'en_attente_depart', label: 'Préparer au chargement' },
  { value: 'en_transit', label: 'Valider départ véhicule' },
  { value: 'arrive_agence', label: 'Pointer arrivée groupée à l’agence' },
];

export function BatchManifestPanel({
  agencies,
  checkpoints,
  vehicles,
  parcels,
  currentAgency,
  actor,
  isOnline,
  onNotify,
  onCompleted,
}: BatchManifestPanelProps) {
  const activeVehicles = useMemo(
    () => vehicles.filter((v) => v.isActive !== false),
    [vehicles]
  );
  const corridorStops = useMemo(
    () => buildMergedCorridorStops(agencies, checkpoints),
    [agencies, checkpoints]
  );

  const [vehicleId, setVehicleId] = useState<string>(() => activeVehicles[0]?.id || '');
  const [actionStatus, setActionStatus] = useState<ParcelStatus>('en_transit');
  const [targetStopId, setTargetStopId] = useState<string>(
    () => currentAgency?.id || corridorStops[0]?.id || ''
  );
  const [customStop, setCustomStop] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [batchParcels, setBatchParcels] = useState<Parcel[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [lastManifest, setLastManifest] = useState<{
    manifestNumber: string;
    vehiclePlate: string;
    driverName?: string;
    driverPhone?: string;
    originLabel: string;
    destinationLabel: string;
    actionLabel: string;
    parcels: Parcel[];
    offlineQueued: number;
  } | null>(null);

  const selectedVehicle = activeVehicles.find((v) => v.id === vehicleId) || activeVehicles[0];
  const selectedStop = corridorStops.find(
    (s) => s.id === targetStopId || s.agencyId === targetStopId
  );

  const eligibleParcels = useMemo(
    () =>
      parcels.filter(
        (p) =>
          !p.isArchived &&
          p.status !== 'livre' &&
          p.status !== 'annule' &&
          !batchParcels.some((b) => b.trackingCode === p.trackingCode)
      ),
    [parcels, batchParcels]
  );

  const totalWeightKg = useMemo(
    () => batchParcels.reduce((sum, p) => sum + (Number(p.weightKg) || 0), 0),
    [batchParcels]
  );

  const totalBoxes = useMemo(
    () => batchParcels.reduce((sum, p) => sum + Math.max(1, p.parcelCount || 1), 0),
    [batchParcels]
  );

  const addParcelToBatch = async (rawCode: string, method: ScanMethod = 'manual') => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    if (batchParcels.some((p) => p.trackingCode === clean)) {
      onNotify(`Colis ${clean} déjà présent dans ce lot.`, 'info');
      return;
    }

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

    if (!found) {
      onNotify(`Colis introuvable : ${clean}`, 'warning');
      return;
    }
    if (found.status === 'livre' || found.status === 'annule') {
      onNotify(`Colis ${clean} déjà clôturé (${PARCEL_STATUS_META[found.status].label}).`, 'warning');
      return;
    }

    setBatchParcels((prev) => [found!, ...prev]);
    setCodeInput('');
    setLastManifest(null);
    onNotify(`Colis ${found.trackingCode} ajouté au manifeste (${method.toUpperCase()}).`, 'success');
  };

  const handleValidateBatch = async () => {
    if (batchParcels.length === 0) {
      onNotify('Ajoutez au moins un colis dans le lot avant de valider.', 'warning');
      return;
    }
    if (!selectedVehicle) {
      onNotify('Sélectionnez un véhicule pour le chargement en lot.', 'warning');
      return;
    }

    const chosenAgency =
      targetStopId === '__custom__'
        ? {
            id: currentAgency?.id || 'custom-transit',
            name: customStop.trim() || currentAgency?.name || 'Point de transit',
            city: stripAgencyPrefix(customStop.trim()) || customStop.trim() || currentAgency?.city || 'Madagascar',
          }
        : selectedStop
        ? {
            id: selectedStop.agencyId || selectedStop.id,
            name: selectedStop.name,
            city: selectedStop.city,
          }
        : currentAgency
        ? { id: currentAgency.id, name: currentAgency.name, city: currentAgency.city }
        : null;

    if (!chosenAgency || !chosenAgency.name.trim()) {
      onNotify('Choisissez ou saisissez un point de transit / destination pour ce lot.', 'warning');
      return;
    }

    setSubmitting(true);
    let syncedCount = 0;
    let queuedCount = 0;
    const processedParcels: Parcel[] = [];
    const failedCodes: string[] = [];

    const actionMeta = BATCH_ACTIONS.find((a) => a.value === actionStatus);
    const noteText = `Manifeste ${selectedVehicle.plateNumber} — ${actionMeta?.label || PARCEL_STATUS_META[actionStatus].label} (${chosenAgency.city})`;

    try {
      for (const p of batchParcels) {
        const opts = {
          scanMethod: 'manual' as ScanMethod,
          note: noteText,
          vehicleId: selectedVehicle.id,
          vehiclePlate: selectedVehicle.plateNumber,
        };

        if (!isOnline) {
          enqueueOfflineCheckpointAction({
            parcel: p,
            newStatus: actionStatus,
            agency: chosenAgency,
            actor,
            options: opts,
          });
          queuedCount += 1;
          processedParcels.push(p);
          continue;
        }

        try {
          await updateParcelCheckpoint(p, actionStatus, chosenAgency, actor, opts);
          syncedCount += 1;
          processedParcels.push(p);
        } catch (err) {
          if (isLikelyNetworkOfflineError(err)) {
            enqueueOfflineCheckpointAction({
              parcel: p,
              newStatus: actionStatus,
              agency: chosenAgency,
              actor,
              options: opts,
            });
            queuedCount += 1;
            processedParcels.push(p);
          } else {
            failedCodes.push(p.trackingCode);
          }
        }
      }

      if (processedParcels.length > 0) {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const manifestNumber = `MAN-${String(now.getFullYear()).slice(-2)}${pad(now.getMonth() + 1)}${pad(
          now.getDate()
        )}-${pad(now.getHours())}${pad(now.getMinutes())}`;

        setLastManifest({
          manifestNumber,
          vehiclePlate: selectedVehicle.plateNumber,
          driverName: selectedVehicle.driverName,
          driverPhone: selectedVehicle.driverPhone,
          originLabel: currentAgency?.name || chosenAgency.name,
          destinationLabel: chosenAgency.name,
          actionLabel: actionMeta?.label || PARCEL_STATUS_META[actionStatus].shortLabel,
          parcels: processedParcels,
          offlineQueued: queuedCount,
        });

        setBatchParcels((prev) => prev.filter((item) => failedCodes.includes(item.trackingCode)));
        await onCompleted();
      }

      if (failedCodes.length > 0) {
        onNotify(
          `${processedParcels.length} colis validé(s), mais ${failedCodes.length} refusé(s) (${failedCodes.join(', ')}).`,
          'warning'
        );
      } else if (queuedCount > 0 && syncedCount === 0) {
        onNotify(
          `Hors-ligne : ${queuedCount} colis enregistrés dans la file locale. Le bordereau PDF est prêt.`,
          'info'
        );
      } else {
        onNotify(
          `Manifeste validé : ${processedParcels.length} colis affectés au véhicule ${selectedVehicle.plateNumber}.`,
          'success'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const capacityRatio =
    selectedVehicle && selectedVehicle.capacityKg > 0
      ? Math.min(100, Math.round((totalWeightKg / selectedVehicle.capacityKg) * 100))
      : 0;

  return (
    <section className="bg-white border-2 border-slate-900 rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ClipboardList className="w-5 h-5 text-emerald-700" />
            Chargement véhicule en lot (Manifeste)
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Scannez ou sélectionnez plusieurs colis à la suite pour un même véhicule et imprimez le bordereau de route.
          </p>
        </div>
        {lastManifest && (
          <button
            type="button"
            onClick={() =>
              downloadVehicleManifestPdf({
                manifestNumber: lastManifest.manifestNumber,
                vehiclePlate: lastManifest.vehiclePlate,
                driverName: lastManifest.driverName,
                driverPhone: lastManifest.driverPhone,
                originLabel: lastManifest.originLabel,
                destinationLabel: lastManifest.destinationLabel,
                actionLabel: lastManifest.actionLabel,
                agentName: actor.displayName,
                parcels: lastManifest.parcels,
              })
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-xl min-h-[42px] shrink-0"
          >
            <FileText className="w-4 h-4" />
            Bordereau PDF ({lastManifest.parcels.length} colis)
          </button>
        )}
      </div>

      {lastManifest && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-950">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                Manifeste {lastManifest.manifestNumber} enregistré ({lastManifest.vehiclePlate})
              </div>
              <div className="text-emerald-800 mt-0.5">
                {lastManifest.parcels.length} fiche(s) · {lastManifest.actionLabel} → {lastManifest.destinationLabel}
                {lastManifest.offlineQueued > 0 && (
                  <span className="inline-flex items-center gap-1 ml-2 font-semibold text-amber-800">
                    <WifiOff className="w-3 h-3" /> {lastManifest.offlineQueued} en file hors-ligne
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              downloadVehicleManifestPdf({
                manifestNumber: lastManifest.manifestNumber,
                vehiclePlate: lastManifest.vehiclePlate,
                driverName: lastManifest.driverName,
                driverPhone: lastManifest.driverPhone,
                originLabel: lastManifest.originLabel,
                destinationLabel: lastManifest.destinationLabel,
                actionLabel: lastManifest.actionLabel,
                agentName: actor.displayName,
                parcels: lastManifest.parcels,
              })
            }
            className="px-3.5 py-2 bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 font-semibold rounded-lg shrink-0"
          >
            Télécharger le bordereau PDF
          </button>
        </div>
      )}

      {/* Vehicle, Step, and Target Checkpoint Selection */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Véhicule affecté</label>
          <select
            value={selectedVehicle?.id || ''}
            onChange={(e) => setVehicleId(e.target.value)}
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
          >
            {activeVehicles.length === 0 ? (
              <option value="">Aucun véhicule configuré</option>
            ) : (
              activeVehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} — {v.driverName || v.type} ({v.capacityKg} kg)
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Étape du lot</label>
          <select
            value={actionStatus}
            onChange={(e) => setActionStatus(e.target.value as ParcelStatus)}
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
          >
            {BATCH_ACTIONS.map((act) => (
              <option key={act.value} value={act.value}>
                {act.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Point de transit / agence</label>
          <select
            value={targetStopId}
            onChange={(e) => setTargetStopId(e.target.value)}
            className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
          >
            {corridorStops.map((s) => (
              <option key={s.id} value={s.agencyId || s.id}>
                {s.name} ({s.city})
              </option>
            ))}
            <option value="__custom__">+ Saisir un point manuellement...</option>
          </select>
        </div>
      </div>

      {targetStopId === '__custom__' && (
        <input
          type="text"
          value={customStop}
          onChange={(e) => setCustomStop(e.target.value)}
          placeholder="Ex. Embarcadère Soanierana-Ivongo, Moramanga..."
          className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl min-h-[44px]"
        />
      )}

      {/* Scanner + Quick Add Row */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold rounded-xl min-h-[46px] shrink-0"
        >
          <QrCode className="w-4 h-4" />
          Scanner pour ajouter
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void addParcelToBatch(codeInput, 'manual');
          }}
          className="flex-1 flex gap-2"
        >
          <input
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="Ajouter par code colis (ex. 261213-0001)"
            className="flex-1 px-3 py-2.5 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl min-h-[46px]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl min-h-[46px] shrink-0"
          >
            <Plus className="w-4 h-4" />
            Ajouter
          </button>
        </form>
      </div>

      {/* Selected Batch Summary & Capacity Bar */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-bold text-slate-900 flex items-center gap-2">
            <PackagePlus className="w-4 h-4 text-emerald-700" />
            Colis dans le lot : {batchParcels.length} fiche(s) · {totalBoxes} colis ·{' '}
            <span className="font-mono tabular-nums">{totalWeightKg.toFixed(1)} kg</span>
          </div>
          {selectedVehicle && (
            <span
              className={`font-mono font-semibold tabular-nums ${
                totalWeightKg > selectedVehicle.capacityKg ? 'text-rose-700' : 'text-slate-600'
              }`}
            >
              Charge véhicule : {capacityRatio}% ({totalWeightKg.toFixed(1)} / {selectedVehicle.capacityKg} kg)
            </span>
          )}
        </div>

        {selectedVehicle && (
          <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${
                totalWeightKg > selectedVehicle.capacityKg ? 'bg-rose-600' : 'bg-emerald-700'
              }`}
              style={{ width: `${capacityRatio}%` }}
            />
          </div>
        )}

        {batchParcels.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            Aucun colis ajouté au manifeste pour le moment. Scannez des colis ou sélectionnez-en ci-dessous.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl max-h-60 overflow-y-auto">
            {batchParcels.map((p) => (
              <div key={p.trackingCode} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900">
                    {p.trackingCode}{' '}
                    <span className="font-sans font-normal text-slate-500">
                      · {p.originAgencyName} → {p.destinationAgencyName}
                    </span>
                  </div>
                  <div className="text-slate-600 truncate">
                    {p.recipientName} · {p.weightKg} kg · {PARCEL_STATUS_META[p.status]?.shortLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setBatchParcels((prev) => prev.filter((item) => item.trackingCode !== p.trackingCode))
                  }
                  className="p-1.5 text-slate-400 hover:text-rose-700 rounded-lg"
                  aria-label={`Retirer ${p.trackingCode}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {batchParcels.length > 0 && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => setBatchParcels([])}
              className="px-3.5 py-2.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Vider le lot
            </button>
          )}
          <button
            type="button"
            disabled={submitting || batchParcels.length === 0 || !selectedVehicle}
            onClick={() => void handleValidateBatch()}
            className="inline-flex items-center gap-2 px-5 py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-sm font-bold rounded-xl min-h-[46px]"
          >
            <Truck className="w-4 h-4" />
            {submitting
              ? 'Validation du lot...'
              : `Valider le lot (${batchParcels.length} colis)`}
          </button>
        </div>
      </div>

      {/* Quick Pick from Eligible Parcels */}
      {eligibleParcels.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            Ajout rapide depuis la file active ({eligibleParcels.length})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
            {eligibleParcels.slice(0, 12).map((p) => (
              <button
                key={p.trackingCode}
                type="button"
                onClick={() => void addParcelToBatch(p.trackingCode, 'manual')}
                className="text-left px-3 py-2 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900">{p.trackingCode}</div>
                  <div className="text-slate-600 truncate">
                    {p.originAgencyName} → {p.destinationAgencyName} ({p.weightKg} kg)
                  </div>
                </div>
                <span className="px-2 py-1 bg-white border border-slate-200 text-emerald-800 font-semibold rounded-lg shrink-0">
                  + Lot
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {scannerOpen && (
        <QrScannerModal
          onDetected={(code, method) => {
            setScannerOpen(false);
            void addParcelToBatch(code, method);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </section>
  );
}
