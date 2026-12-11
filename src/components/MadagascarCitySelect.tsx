import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe2, Loader2, X } from 'lucide-react';
import {
  MadagascarPlace,
  getAllAlphabeticalPlaces,
  normalizePlaceKey,
  searchOsmMadagascarPlaces,
} from '../utils/madagascarPlaces';

interface MadagascarCitySelectProps {
  value: string;
  onChange: (city: string) => void;
  required?: boolean;
  ariaLabel?: string;
  placeholder?: string;
}

export function MadagascarCitySelect({
  value,
  onChange,
  required = true,
  ariaLabel = 'Ville',
  placeholder = 'Saisir ou choisir une ville...',
}: MadagascarCitySelectProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [filterText, setFilterText] = useState(value);
  const [extraOsmPlaces, setExtraOsmPlaces] = useState<MadagascarPlace[]>([]);
  const [osmSearching, setOsmSearching] = useState(false);
  const [osmFeedback, setOsmFeedback] = useState<string | null>(null);

  // Keep input text synced when parent changes value (e.g. opening Edit modal)
  useEffect(() => {
    setFilterText(value);
  }, [value]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const allAlphabeticalPlaces = useMemo(() => {
    const base = getAllAlphabeticalPlaces();
    const byKey = new Map<string, MadagascarPlace>();

    for (const p of base) {
      byKey.set(normalizePlaceKey(p.name), p);
    }
    for (const p of extraOsmPlaces) {
      const k = normalizePlaceKey(p.name);
      if (k && !byKey.has(k)) {
        byKey.set(k, p);
      }
    }

    const currentTrimmed = value.trim();
    if (currentTrimmed) {
      const currentKey = normalizePlaceKey(currentTrimmed);
      if (currentKey && !byKey.has(currentKey)) {
        byKey.set(currentKey, {
          name: currentTrimmed,
          coords: { lat: -18.8792, lng: 47.5079 },
          source: 'osm',
        });
      }
    }

    return Array.from(byKey.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
    );
  }, [value, extraOsmPlaces]);

  const filteredPlaces = useMemo(() => {
    const queryNorm = normalizePlaceKey(filterText);
    if (!queryNorm) return allAlphabeticalPlaces;

    return allAlphabeticalPlaces.filter((place) => {
      const nameNorm = normalizePlaceKey(place.name);
      const regionNorm = normalizePlaceKey(place.region);
      const aliasMatch = (place.aliases || []).some((al) =>
        normalizePlaceKey(al).includes(queryNorm)
      );
      return nameNorm.includes(queryNorm) || regionNorm.includes(queryNorm) || aliasMatch;
    });
  }, [allAlphabeticalPlaces, filterText]);

  const handleSelectCity = (cityName: string) => {
    setFilterText(cityName);
    onChange(cityName);
    setOsmFeedback(null);
    setIsOpen(false);
  };

  const handleOsmLookup = async () => {
    const q = filterText.trim();
    if (q.length < 2) return;
    setOsmSearching(true);
    setOsmFeedback(null);
    try {
      const results = await searchOsmMadagascarPlaces(q);
      if (results.length === 0) {
        setOsmFeedback(`Aucune localité trouvée sur OpenStreetMap pour « ${q} ».`);
        return;
      }
      setExtraOsmPlaces((prev) => [...prev, ...results]);
      setOsmFeedback(`${results.length} localité(s) OpenStreetMap ajoutée(s) par ordre alphabétique.`);
      setIsOpen(true);
    } finally {
      setOsmSearching(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          required={required}
          value={filterText}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            const nextVal = e.target.value;
            setFilterText(nextVal);
            onChange(nextVal);
            setOsmFeedback(null);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setIsOpen(false);
            } else if (e.key === 'Enter' && isOpen && filteredPlaces.length > 0) {
              const exact = filteredPlaces.find(
                (p) => normalizePlaceKey(p.name) === normalizePlaceKey(filterText)
              );
              if (exact || filteredPlaces.length === 1) {
                e.preventDefault();
                handleSelectCity((exact || filteredPlaces[0]).name);
              }
            }
          }}
          placeholder={placeholder}
          className="w-full pl-3 pr-16 py-2 text-sm bg-white border border-slate-300 rounded-xl min-h-[40px] focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {filterText && (
            <button
              type="button"
              onClick={() => {
                setFilterText('');
                onChange('');
                setOsmFeedback(null);
                setIsOpen(true);
              }}
              aria-label="Effacer la saisie"
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            aria-label="Ouvrir la liste des villes"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute z-40 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>
              Ordre alphabétique ({filteredPlaces.length} / {allAlphabeticalPlaces.length})
            </span>
            <span>OpenStreetMap MG</span>
          </div>

          <ul role="listbox" className="max-h-56 overflow-y-auto divide-y divide-slate-50">
            {filteredPlaces.length === 0 ? (
              <li className="px-3 py-3 text-xs text-slate-500 text-center">
                Aucune ville correspondante dans la liste locale.
              </li>
            ) : (
              filteredPlaces.map((place) => {
                const isSelected = normalizePlaceKey(value) === normalizePlaceKey(place.name);
                return (
                  <li key={place.name}>
                    <button
                      type="button"
                      onClick={() => handleSelectCity(place.name)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                        isSelected
                          ? 'bg-emerald-50 text-emerald-900 font-semibold'
                          : 'text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">
                        {place.name}
                        {place.region ? (
                          <span className="text-slate-400 font-normal"> · {place.region}</span>
                        ) : null}
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          {filterText.trim().length >= 2 && (
            <div className="p-2 bg-slate-50 border-t border-slate-200 space-y-1.5">
              <button
                type="button"
                disabled={osmSearching}
                onClick={() => void handleOsmLookup()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-slate-200 rounded-lg min-h-[34px]"
              >
                {osmSearching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Globe2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {osmSearching
                    ? 'Recherche sur OpenStreetMap...'
                    : `Chercher « ${filterText.trim()} » sur OpenStreetMap`}
                </span>
              </button>
              {osmFeedback && (
                <p className="text-[11px] text-slate-600 text-center">{osmFeedback}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
