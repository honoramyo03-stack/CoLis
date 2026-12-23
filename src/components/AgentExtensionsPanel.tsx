import React, { useEffect, useRef, useState } from 'react';
import { Banknote, Calendar, Fuel, Navigation, Square, Truck } from 'lucide-react';
import {
  addVehicleExpense,
  fetchDepartures,
  publishVehicleLocation,
  submitCashHandover,
  updateDepartureLoad,
} from '../services/extensionsService';
import { subscribeDepartures } from '../services/realtimeService';
import { getTodayDateKey } from '../services/logisticsService';
import {
  DEPARTURE_STATUS_META,
  DepartureStatus,
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  ScheduledDeparture,
  Vehicle,
  formatMGA,
} from '../types/logistics';

interface AgentExtensionsPanelProps {
  vehicles: Vehicle[];
  actorUid: string;
  actorName: string;
  agencyId: string;
  agencyName: string;
  expectedDailyCashMGA: number;
  notify: (msg: string, tone?: 'success' | 'info' | 'warning' | 'error') => void;
}

export function AgentExtensionsPanel({
  vehicles,
  actorUid,
  actorName,
  agencyId,
  agencyName,
  expectedDailyCashMGA,
  notify,
}: AgentExtensionsPanelProps) {
  const [section, setSection] = useState<'gps' | 'cash' | 'expense' | 'departures'>('gps');
  const [departures, setDepartures] = useState<ScheduledDeparture[]>([]);

  // GPS sharing state (throttled every >= 20s and >= 50m)
  const [gpsVehicleId, setGpsVehicleId] = useState('');
  const [gpsActive, setGpsActive] = useState(false);
  const [lastGpsText, setLastGpsText] = useState<string>('');
  const watchIdRef = useRef<number | null>(null);
  const lastSentAtRef = useRef<number>(0);

  // Cash handover state
  const [declaredCash, setDeclaredCash] = useState<string>(String(expectedDailyCashMGA || 0));
  const [cashNote, setCashNote] = useState('');
  const [submittingCash, setSubmittingCash] = useState(false);

  // Vehicle expense state
  const [expVehicleId, setExpVehicleId] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('carburant');
  const [expAmount, setExpAmount] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [submittingExp, setSubmittingExp] = useState(false);

  useEffect(() => {
    setDeclaredCash(String(expectedDailyCashMGA || 0));
  }, [expectedDailyCashMGA]);

  useEffect(() => {
    if (vehicles.length > 0) {
      setGpsVehicleId((p) => p || vehicles[0].id);
      setExpVehicleId((p) => p || vehicles[0].id);
    }
  }, [vehicles]);

  useEffect(() => {
    const unsub = subscribeDepartures(setDepartures);
    return () => {
      unsub();
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const toggleGpsSharing = () => {
    if (gpsActive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setGpsActive(false);
      notify('Partage GPS arrêté.', 'info');
      return;
    }

    const vehicle = vehicles.find((v) => v.id === gpsVehicleId);
    if (!vehicle) {
      notify('Sélectionnez un véhicule d’abord.', 'warning');
      return;
    }
    if (!navigator.geolocation) {
      notify('Géolocalisation non supportée par cet appareil.', 'warning');
      return;
    }

    setGpsActive(true);
    notify(`Partage GPS actif pour ${vehicle.plateNumber}.`, 'success');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastSentAtRef.current < 20000) return; // Throttle 20s for quota efficiency
        lastSentAtRef.current = now;
        const { latitude, longitude, speed, heading } = pos.coords;
        const speedKmh = speed && speed > 0 ? Math.round(speed * 3.6) : 0;
        setLastGpsText(`${latitude.toFixed(4)}, ${longitude.toFixed(4)} (${speedKmh} km/h)`);
        void publishVehicleLocation({
          vehicleId: vehicle.id,
          plateNumber: vehicle.plateNumber,
          vehicleLabel: vehicle.model || vehicle.type,
          lat: latitude,
          lng: longitude,
          speedKmh,
          heading: heading || 0,
          status: speedKmh > 3 ? 'en_route' : 'arret',
        }).catch(() => {});
      },
      () => {
        notify('Impossible de lire la position GPS.', 'warning');
        setGpsActive(false);
      },
      { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 }
    );
  };

  const handleCashSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingCash(true);
    try {
      await submitCashHandover({
        dateKey: getTodayDateKey(),
        agencyId,
        agencyName: agencyName || 'Agence',
        agentUid: actorUid,
        agentName: actorName,
        expectedAmountMGA: expectedDailyCashMGA,
        declaredAmountMGA: Number(declaredCash || 0),
        note: cashNote,
      });
      setCashNote('');
      notify('Remise de caisse soumise pour validation.', 'success');
    } catch {
      notify('Erreur lors de la remise de caisse.', 'error');
    } finally {
      setSubmittingCash(false);
    }
  };

  const handleExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const vehicle = vehicles.find((v) => v.id === expVehicleId);
    if (!vehicle || !(Number(expAmount) > 0)) return;
    setSubmittingExp(true);
    try {
      await addVehicleExpense({
        vehicleId: vehicle.id,
        vehiclePlate: vehicle.plateNumber,
        category: expCategory,
        amountMGA: Number(expAmount),
        description: expDesc,
        expenseDate: new Date().toISOString().slice(0, 10),
        createdByUid: actorUid,
        createdByName: actorName,
      });
      setExpAmount('');
      setExpDesc('');
      notify('Dépense véhicule enregistrée.', 'success');
    } catch {
      notify('Erreur enregistrement dépense.', 'error');
    } finally {
      setSubmittingExp(false);
    }
  };

  const handleDepartureStatus = async (dep: ScheduledDeparture, status: DepartureStatus) => {
    try {
      await updateDepartureLoad(dep, { status });
      setDepartures((prev) => prev.map((d) => (d.id === dep.id ? { ...d, status } : d)));
      notify(`Départ ${dep.originCity} → ${dep.destinationCity} mis à jour.`, 'success');
    } catch {
      notify('Impossible de mettre à jour ce départ.', 'error');
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
        {[
          { id: 'gps', label: 'GPS Chauffeur', icon: Navigation },
          { id: 'departures', label: 'Départs', icon: Calendar },
          { id: 'cash', label: 'Remise caisse', icon: Banknote },
          { id: 'expense', label: 'Dépenses trajet', icon: Fuel },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id as typeof section)}
              className={`flex-1 min-w-[110px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors ${
                section === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {section === 'gps' && (
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Activez le partage GPS pendant la rotation (mise à jour espacée toutes les 20s pour économiser batterie et forfait 3G).
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={gpsVehicleId}
              onChange={(e) => setGpsVehicleId(e.target.value)}
              disabled={gpsActive}
              className="flex-1 px-3 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl min-h-[42px]"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plateNumber} · {v.model || v.type}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleGpsSharing}
              className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold rounded-xl min-h-[42px] text-white ${
                gpsActive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-700 hover:bg-emerald-800'
              }`}
            >
              {gpsActive ? <Square className="w-3.5 h-3.5" /> : <Navigation className="w-3.5 h-3.5" />}
              {gpsActive ? 'Arrêter GPS' : 'Partager ma position'}
            </button>
          </div>
          {lastGpsText && (
            <div className="text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              Dernière position envoyée : {lastGpsText}
            </div>
          )}
        </div>
      )}

      {section === 'departures' && (
        <div className="space-y-2.5">
          {departures.length === 0 ? (
            <p className="text-xs text-slate-500">Aucun départ programmé.</p>
          ) : (
            departures.slice(0, 6).map((dep) => {
              const meta = DEPARTURE_STATUS_META[dep.status] || DEPARTURE_STATUS_META.planifie;
              return (
                <div key={dep.id} className="border border-slate-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-emerald-700" />
                      {dep.originCity} → {dep.destinationCity} ({dep.departureDate} {dep.departureTime})
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {dep.vehiclePlate || 'Véhicule à affecter'} · {dep.bookedKg}/{dep.capacityKg} kg · Statut : {meta.label}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(['embarquement', 'parti', 'arrive'] as DepartureStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => void handleDepartureStatus(dep, st)}
                        className={`px-2.5 py-1.5 rounded-lg font-semibold ${
                          dep.status === st ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {DEPARTURE_STATUS_META[st].label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {section === 'cash' && (
        <form onSubmit={handleCashSubmit} className="space-y-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center justify-between">
            <span className="text-slate-600">Montant attendu du jour (colis payés) :</span>
            <span className="font-mono font-bold text-slate-900 text-sm">{formatMGA(expectedDailyCashMGA)}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Montant réel déclaré (Ar)</label>
              <input
                type="number"
                required
                min={0}
                value={declaredCash}
                onChange={(e) => setDeclaredCash(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Observation (facultatif)</label>
              <input
                value={cashNote}
                onChange={(e) => setCashNote(e.target.value)}
                placeholder="Ex. Billet abîmé, versement MVola..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={submittingCash}
            className="w-full sm:w-auto px-5 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl"
          >
            {submittingCash ? 'Envoi...' : 'Soumettre la remise de caisse'}
          </button>
        </form>
      )}

      {section === 'expense' && (
        <form onSubmit={handleExpenseSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={expVehicleId}
              onChange={(e) => setExpVehicleId(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.plateNumber}</option>
              ))}
            </select>
            <select
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            >
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                <option key={val} value={val}>{label}</option>
              ))}
            </select>
            <input
              type="number"
              required
              min={1}
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="Montant en Ariary"
              className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="Détail (station, bac Soanierana, pièce changée...)"
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={submittingExp}
              className="px-5 py-2.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl whitespace-nowrap"
            >
              {submittingExp ? 'Ajout...' : 'Enregistrer dépense'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
