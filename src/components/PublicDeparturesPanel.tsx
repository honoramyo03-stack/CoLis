import React from 'react';
import { AlertTriangle, Calendar, Clock, CloudRain, MapPin, Navigation, Truck } from 'lucide-react';
import { useI18n } from '../contexts/I18nContext';
import {
  DEPARTURE_STATUS_META,
  ROAD_STATUS_META,
  RoadAdvisory,
  ScheduledDeparture,
  TRANSPORT_MODE_LABELS,
} from '../types/logistics';

interface PublicDeparturesPanelProps {
  departures: ScheduledDeparture[];
  advisories: RoadAdvisory[];
  compact?: boolean;
  onViewAll?: () => void;
}

const TONE_CLASSES: Record<'neutral' | 'amber' | 'emerald' | 'crimson', string> = {
  neutral: 'bg-slate-100 text-slate-700',
  amber: 'bg-amber-50 text-amber-800 border border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  crimson: 'bg-rose-50 text-rose-800 border border-rose-200',
};

export function RoadAdvisoryBanner({ advisories }: { advisories: RoadAdvisory[] }) {
  const { t } = useI18n();
  if (advisories.length === 0) return null;

  const hasAlert = advisories.some((a) => a.status !== 'fluide');
  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
        hasAlert ? 'bg-amber-50/70 border-amber-200' : 'bg-white border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {hasAlert ? (
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          ) : (
            <CloudRain className="w-4 h-4 text-emerald-700 shrink-0" />
          )}
          <h3 className="text-sm font-bold text-slate-900">{t('road_bulletin_title')}</h3>
        </div>
        <span className="text-xs text-slate-500">
          {advisories.length} tronçon(s) suivi(s)
        </span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {advisories.map((adv) => {
          const meta = ROAD_STATUS_META[adv.status] || ROAD_STATUS_META.fluide;
          return (
            <div
              key={adv.id}
              className="bg-white border border-slate-200/80 rounded-xl px-3.5 py-2.5 space-y-1 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 truncate">{adv.segmentLabel}</span>
                <span className={`px-2 py-0.5 rounded-md font-semibold shrink-0 ${TONE_CLASSES[meta.tone]}`}>
                  {meta.shortLabel}
                </span>
              </div>
              <div className="text-slate-500 flex flex-wrap items-center gap-1.5">
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{adv.fromCity} → {adv.toCity}</span>
                {adv.extraDelayHours > 0 && (
                  <span className="text-amber-800 font-semibold tabular-nums">
                    (+{adv.extraDelayHours}h)
                  </span>
                )}
              </div>
              {(adv.weatherNote || adv.message) && (
                <p className="text-slate-600 leading-snug">
                  {adv.weatherNote ? `${adv.weatherNote}${adv.message ? ' · ' : ''}` : ''}
                  {adv.message}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PublicDeparturesPanel({
  departures,
  advisories,
  compact = false,
  onViewAll,
}: PublicDeparturesPanelProps) {
  const { t } = useI18n();
  const visible = compact
    ? departures.filter((d) => d.status !== 'annule' && d.status !== 'arrive').slice(0, 4)
    : departures;

  const extraDelayForRoute = (originCity: string, destCity: string): number => {
    return advisories.reduce((acc, adv) => {
      if (adv.status === 'fluide' || !adv.extraDelayHours) return acc;
      const oMatch = originCity.toLowerCase().includes(adv.fromCity.toLowerCase());
      const dMatch = destCity.toLowerCase().includes(adv.toCity.toLowerCase());
      if (oMatch || dMatch || adv.status === 'route_coupee' || adv.status === 'bac_suspendu') {
        return acc + Number(adv.extraDelayHours || 0);
      }
      return acc;
    }, 0);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
            <Truck className="w-4 h-4" />
            <span>{compact ? t('next_departures') : 'Planning public RN5'}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            {t('departures_title')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            {t('departures_subtitle')}
          </p>
        </div>
        {compact && onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-xl min-h-[40px] whitespace-nowrap self-start sm:self-auto"
          >
            <Calendar className="w-3.5 h-3.5" />
            {t('view_all_departures')}
          </button>
        )}
      </div>

      {!compact && <RoadAdvisoryBanner advisories={advisories} />}

      {visible.length === 0 ? (
        <div className="bg-slate-50 border border-dashed border-slate-200 rounded-xl p-8 text-center space-y-2">
          <Calendar className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-600">{t('no_departures')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visible.map((dep) => {
            const meta = DEPARTURE_STATUS_META[dep.status] || DEPARTURE_STATUS_META.planifie;
            const remainingKg = Math.max(0, Number(dep.capacityKg || 0) - Number(dep.bookedKg || 0));
            const loadPct =
              dep.capacityKg > 0
                ? Math.min(100, Math.round((Number(dep.bookedKg || 0) / Number(dep.capacityKg)) * 100))
                : 0;
            const extraDelay = extraDelayForRoute(dep.originCity, dep.destinationCity);
            const totalHours = Number(dep.estimatedDurationHours || 24) + extraDelay;

            return (
              <div
                key={dep.id}
                className="border border-slate-200 rounded-xl p-4 sm:p-5 bg-slate-50/40 hover:bg-white transition-colors space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
                      <span>{dep.code || dep.id}</span>
                      {dep.vehiclePlate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-slate-700">{dep.vehiclePlate}</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span>{dep.originCity}</span>
                      <Navigation className="w-3.5 h-3.5 text-emerald-700 shrink-0 rotate-90" />
                      <span>{dep.destinationCity}</span>
                    </h3>
                  </div>
                  <span className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap ${TONE_CLASSES[meta.tone]}`}>
                    {meta.label}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="bg-white border border-slate-200/80 rounded-lg px-2.5 py-2">
                    <div className="text-slate-500 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Départ
                    </div>
                    <div className="font-semibold text-slate-900 tabular-nums mt-0.5">
                      {dep.departureDate} · {dep.departureTime}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/80 rounded-lg px-2.5 py-2">
                    <div className="text-slate-500 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {t('cutoff')}
                    </div>
                    <div className="font-semibold text-slate-900 tabular-nums mt-0.5">
                      {dep.cutoffTime || '1h avant'}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200/80 rounded-lg px-2.5 py-2 col-span-2 sm:col-span-1">
                    <div className="text-slate-500">Durée estimée</div>
                    <div className={`font-semibold tabular-nums mt-0.5 ${extraDelay > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                      ~{totalHours} h {extraDelay > 0 ? `(+${extraDelay}h route)` : ''}
                    </div>
                  </div>
                </div>

                {/* Capacity progress bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      {t('remaining_capacity')} : <strong className="text-slate-900 tabular-nums">{remainingKg.toFixed(0)} kg</strong> / {dep.capacityKg} kg
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {dep.bookedParcels} colis ({loadPct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        loadPct >= 90 ? 'bg-rose-600' : loadPct >= 70 ? 'bg-amber-500' : 'bg-emerald-600'
                      }`}
                      style={{ width: `${loadPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
                  <span>
                    {dep.vehicleLabel || 'Véhicule partenaire'} ·{' '}
                    {TRANSPORT_MODE_LABELS[dep.transportMode || 'standard'] || dep.transportMode}
                  </span>
                  {dep.publicNote && (
                    <span className="text-slate-700 font-medium">{dep.publicNote}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
