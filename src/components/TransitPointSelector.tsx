import React, { useEffect, useId, useState } from 'react';
import { Ban, CheckCircle2, List, MapPin, PenLine, CircleDot } from 'lucide-react';
import {
  TransitStopItem,
  matchesPassedTransitStop,
  stripAgencyPrefix,
} from '../utils/transitRoute';

export interface SelectedTransitTarget {
  id: string;
  name: string;
  city: string;
  isCustom: boolean;
  isOrigin: boolean;
  isDestination: boolean;
}

interface TransitPointSelectorProps {
  stops: TransitStopItem[];
  selectedStopId: string;
  customPointText: string;
  onSelectStopId: (stopId: string) => void;
  onChangeCustomPointText: (text: string) => void;
  disabled?: boolean;
}

export const CUSTOM_TRANSIT_VALUE = '__custom__';

export function resolveSelectedTransitTarget(
  stops: TransitStopItem[],
  selectedStopId: string,
  customPointText: string,
  fallbackAgency?: { id: string; name: string; city: string }
): { target: SelectedTransitTarget | null; blockedMatch: TransitStopItem | null; error: string | null } {
  if (selectedStopId === CUSTOM_TRANSIT_VALUE) {
    const trimmed = customPointText.trim();
    if (trimmed.length < 2) {
      return {
        target: null,
        blockedMatch: null,
        error: 'Saisissez le nom du point de transit ou choisissez un arrêt dans la liste.',
      };
    }
    const passedMatch = matchesPassedTransitStop(trimmed, stops);
    if (passedMatch) {
      return {
        target: null,
        blockedMatch: passedMatch,
        error: `« ${passedMatch.city} » a déjà été dépassé et ne peut pas être réélectionné.`,
      };
    }
    return {
      target: {
        id: fallbackAgency?.id || 'custom-transit',
        name: trimmed,
        city: stripAgencyPrefix(trimmed) || trimmed,
        isCustom: true,
        isOrigin: false,
        isDestination: false,
      },
      blockedMatch: null,
      error: null,
    };
  }

  const matchedStop = stops.find((s) => s.id === selectedStopId);
  if (!matchedStop) {
    return {
      target: null,
      blockedMatch: null,
      error: 'Sélectionnez un point de transit disponible.',
    };
  }
  if (matchedStop.isPassed) {
    return {
      target: null,
      blockedMatch: matchedStop,
      error: `« ${matchedStop.city} » a déjà été dépassé et ne peut pas être réélectionné.`,
    };
  }

  return {
    target: {
      id: matchedStop.agencyId || matchedStop.id,
      name: matchedStop.name,
      city: matchedStop.city,
      isCustom: false,
      isOrigin: matchedStop.isOrigin,
      isDestination: matchedStop.isDestination,
    },
    blockedMatch: null,
    error: null,
  };
}

export function TransitPointSelector({
  stops,
  selectedStopId,
  customPointText,
  onSelectStopId,
  onChangeCustomPointText,
  disabled = false,
}: TransitPointSelectorProps) {
  const radioName = useId();
  const [displayMode, setDisplayMode] = useState<'radio' | 'dropdown'>(() =>
    stops.length <= 4 ? 'radio' : 'dropdown'
  );

  // Adapt default presentation when switching to a parcel with a very short or long route
  useEffect(() => {
    setDisplayMode(stops.length <= 4 ? 'radio' : 'dropdown');
  }, [stops.length]);

  const isCustomMode = selectedStopId === CUSTOM_TRANSIT_VALUE;
  const customBlockedMatch = isCustomMode
    ? matchesPassedTransitStop(customPointText, stops)
    : null;

  const roleTag = (stop: TransitStopItem) => {
    if (stop.isOrigin) return 'Départ';
    if (stop.isDestination) return 'Destination';
    return 'Transit';
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            <MapPin className="w-4 h-4 text-emerald-700" />
            Point de transit / contrôle du colis
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Choisissez l&apos;étape suivante ou saisissez un point manuellement. Les points déjà dépassés sont verrouillés.
          </p>
        </div>

        {/* Switcher between Radio Buttons and Dropdown List */}
        <div
          role="group"
          aria-label="Mode d'affichage des points de transit"
          className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5 self-start shrink-0"
        >
          <button
            type="button"
            onClick={() => setDisplayMode('radio')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
              displayMode === 'radio'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CircleDot className="w-3.5 h-3.5" />
            Boutons radio
          </button>
          <button
            type="button"
            onClick={() => setDisplayMode('dropdown')}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
              displayMode === 'dropdown'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Liste déroulante
          </button>
        </div>
      </div>

      {/* Compact route strip */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1">
        {stops.map((stop, idx) => (
          <React.Fragment key={stop.id}>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium ${
                stop.isPassed
                  ? 'bg-slate-200/70 border-slate-300 text-slate-500 line-through'
                  : selectedStopId === stop.id
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : stop.isCurrent
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              {stop.isPassed && <CheckCircle2 className="w-3 h-3 shrink-0 text-slate-500" />}
              <span>{stop.city}</span>
            </span>
            {idx < stops.length - 1 && (
              <span className="text-slate-400" aria-hidden="true">
                →
              </span>
            )}
          </React.Fragment>
        ))}
      </div>

      {displayMode === 'radio' ? (
        <div
          role="radiogroup"
          aria-label="Points de transit disponibles"
          className="grid grid-cols-1 sm:grid-cols-2 gap-2"
        >
          {stops.map((stop) => {
            const checked = selectedStopId === stop.id;
            const isLocked = stop.isPassed || disabled;
            return (
              <label
                key={stop.id}
                className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-xs transition-colors ${
                  stop.isPassed
                    ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                    : checked
                    ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold cursor-pointer'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50 cursor-pointer'
                }`}
              >
                <input
                  type="radio"
                  name={radioName}
                  value={stop.id}
                  checked={checked}
                  disabled={isLocked}
                  onChange={() => {
                    if (!stop.isPassed) onSelectStopId(stop.id);
                  }}
                  className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className={stop.isPassed ? 'line-through truncate' : 'truncate'}>
                      {stop.name}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                        stop.isPassed
                          ? 'bg-slate-200 text-slate-600'
                          : stop.isDestination
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {stop.isPassed ? 'Déjà dépassé' : roleTag(stop)}
                    </span>
                  </div>
                  {stop.subtitle && (
                    <div className="text-[11px] text-slate-500 font-normal truncate mt-0.5">
                      {stop.subtitle}
                    </div>
                  )}
                </div>
              </label>
            );
          })}

          {/* Manual entry radio option */}
          <label
            className={`sm:col-span-2 flex items-center gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
              isCustomMode
                ? 'bg-emerald-50 border-emerald-600 text-emerald-950 font-semibold'
                : 'bg-white border-dashed border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <input
              type="radio"
              name={radioName}
              value={CUSTOM_TRANSIT_VALUE}
              checked={isCustomMode}
              disabled={disabled}
              onChange={() => onSelectStopId(CUSTOM_TRANSIT_VALUE)}
              className="w-4 h-4 accent-emerald-700 shrink-0"
            />
            <PenLine className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>Autre point de transit (saisir manuellement)</span>
          </label>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              aria-label="Point de transit"
              value={selectedStopId}
              disabled={disabled}
              onChange={(e) => onSelectStopId(e.target.value)}
              className="flex-1 px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl min-h-[44px]"
            >
              {stops.map((stop) => (
                <option
                  key={stop.id}
                  value={stop.id}
                  disabled={stop.isPassed}
                >
                  {stop.name} ({roleTag(stop)})
                  {stop.isPassed ? ' — Déjà dépassé' : ''}
                </option>
              ))}
              <option value={CUSTOM_TRANSIT_VALUE}>
                + Saisir un autre point manuellement...
              </option>
            </select>

            {!isCustomMode && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelectStopId(CUSTOM_TRANSIT_VALUE)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-xl min-h-[44px] shrink-0"
              >
                <PenLine className="w-3.5 h-3.5" />
                Saisir manuellement
              </button>
            )}
          </div>
        </div>
      )}

      {isCustomMode && (
        <div className="space-y-1.5 pt-1">
          <label className="block text-xs font-medium text-slate-700">
            Point de transit saisi manuellement
          </label>
          <input
            type="text"
            maxLength={120}
            value={customPointText}
            disabled={disabled}
            onChange={(e) => onChangeCustomPointText(e.target.value)}
            placeholder="Ex. Moramanga, Brickaville — Relais, Mahambo..."
            className={`w-full px-3 py-2.5 text-sm bg-white border rounded-xl min-h-[44px] ${
              customBlockedMatch
                ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500'
                : 'border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600'
            }`}
          />
          {customBlockedMatch && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
              <Ban className="w-3.5 h-3.5 shrink-0" />
              <span>
                « {customBlockedMatch.city} » a déjà été dépassé et ne peut pas être réélectionné.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
