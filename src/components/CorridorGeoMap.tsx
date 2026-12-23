import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Compass, MapPin, Navigation } from 'lucide-react';
import {
  Agency,
  Checkpoint,
  PARCEL_STATUS_META,
  TrackingPublic,
  TrackingPublicEvent,
  VehicleLocation,
  formatDateTime,
} from '../types/logistics';
import {
  GeoLatLng as LatLng,
  geocodeMissingPlace,
  lookupKnownPlaceCoords,
  normalizePlaceKey,
} from '../utils/madagascarPlaces';

interface CorridorGeoMapProps {
  tracking: TrackingPublic | null;
  events: TrackingPublicEvent[];
  checkpoints: Checkpoint[];
  agencies: Agency[];
  fallbackOriginCity?: string;
  fallbackDestCity?: string;
  vehicleLocations?: VehicleLocation[];
}

interface ResolvedRouteNode {
  id: string;
  city: string;
  name: string;
  subtitle?: string;
  coords: LatLng;
  isOrigin: boolean;
  isDestination: boolean;
  reached: boolean;
  isCurrent: boolean;
  matchedEvent?: TrackingPublicEvent;
}

function placesMatch(a: string | undefined, b: string | undefined): boolean {
  const na = normalizePlaceKey(a);
  const nb = normalizePlaceKey(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ca = lookupKnownPlaceCoords(na);
  const cb = lookupKnownPlaceCoords(nb);
  if (ca && cb) {
    return Math.abs(ca.lat - cb.lat) < 0.08 && Math.abs(ca.lng - cb.lng) < 0.08;
  }
  return false;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPinIcon(opts: {
  bg: string;
  border: string;
  size: number;
  label?: string;
  ringColor?: string;
}): L.DivIcon {
  const outerSize = opts.ringColor ? opts.size + 12 : opts.size;
  const ringMarkup = opts.ringColor
    ? `<span style="position:absolute;inset:0;border-radius:9999px;border:2px solid ${opts.ringColor};opacity:0.42;background:${opts.ringColor}1a;"></span>`
    : '';
  const innerLabel = opts.label
    ? `<span style="font-family:'Plus Jakarta Sans',sans-serif;font-size:10px;font-weight:700;color:#ffffff;line-height:1;">${escapeHtml(opts.label)}</span>`
    : '';

  return L.divIcon({
    className: '',
    iconSize: [outerSize, outerSize],
    iconAnchor: [outerSize / 2, outerSize / 2],
    popupAnchor: [0, -outerSize / 2 - 4],
    html: `<div style="position:relative;width:${outerSize}px;height:${outerSize}px;display:flex;align-items:center;justify-content:center;">
      ${ringMarkup}
      <div style="position:relative;width:${opts.size}px;height:${opts.size}px;border-radius:9999px;background:${opts.bg};border:2.5px solid ${opts.border};box-shadow:0 2px 6px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;">
        ${innerLabel}
      </div>
    </div>`,
  });
}

export function CorridorGeoMap({
  tracking,
  events,
  checkpoints,
  agencies,
  fallbackOriginCity,
  fallbackDestCity,
  vehicleLocations = [],
}: CorridorGeoMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [dynamicCoords, setDynamicCoords] = useState<Record<string, LatLng>>({});

  // Build ordered base stops from active checkpoints or agencies
  const baseStops = useMemo(() => {
    const activeCheckpoints = checkpoints.filter((c) => c.isActive !== false);
    if (activeCheckpoints.length > 0) {
      return [...activeCheckpoints]
        .sort((a, b) => a.order - b.order)
        .map((c) => ({
          id: c.id,
          city: c.city || c.name,
          name: c.name,
          subtitle: c.subtitle,
        }));
    }
    return agencies
      .filter((a) => a.isActive !== false && !a.isBlocked)
      .sort((a, b) => (a.corridorOrder || 1) - (b.corridorOrder || 1))
      .map((a) => ({
        id: a.id,
        city: a.city,
        name: a.name,
        subtitle: a.address || a.city,
      }));
  }, [checkpoints, agencies]);

  // Fetch Nominatim coordinates only for unknown custom Malagasy places not in dictionary
  useEffect(() => {
    const candidates = new Set<string>();
    baseStops.forEach((s) => {
      if (s.city) candidates.add(s.city);
    });
    if (tracking?.originCity) candidates.add(tracking.originCity);
    if (tracking?.destinationCity) candidates.add(tracking.destinationCity);
    if (tracking?.currentCheckpoint) candidates.add(tracking.currentCheckpoint);
    if (fallbackOriginCity) candidates.add(fallbackOriginCity);
    if (fallbackDestCity) candidates.add(fallbackDestCity);

    const missing = Array.from(candidates).filter((place) => {
      if (lookupKnownPlaceCoords(place)) return false;
      const key = normalizePlaceKey(place);
      return Boolean(key && !dynamicCoords[key]);
    });

    if (missing.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const place of missing.slice(0, 6)) {
        const key = normalizePlaceKey(place);
        const coords = await geocodeMissingPlace(place);
        if (coords && !cancelled) {
          setDynamicCoords((prev) => ({ ...prev, [key]: coords }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [baseStops, tracking, fallbackOriginCity, fallbackDestCity, dynamicCoords]);

  const resolveCoords = useCallback(
    (cityOrName: string | undefined): LatLng | null => {
      const direct = lookupKnownPlaceCoords(cityOrName);
      if (direct) return direct;
      const key = normalizePlaceKey(cityOrName);
      if (key && dynamicCoords[key]) return dynamicCoords[key];
      return null;
    },
    [dynamicCoords]
  );

  // Build route nodes matching tracking origin -> checkpoints -> destination (or network corridor)
  const { routeNodes, strokeColor, hasParcelActive } = useMemo(() => {
    const activeOrigin = tracking?.originCity || fallbackOriginCity || '';
    const activeDest = tracking?.destinationCity || fallbackDestCity || '';
    const parcelMode = Boolean(tracking);

    let orderedStops = [...baseStops];

    if (activeOrigin && activeDest && orderedStops.length > 0) {
      const originIdx = orderedStops.findIndex(
        (s) => placesMatch(s.city, activeOrigin) || placesMatch(s.name, activeOrigin)
      );
      const destIdx = orderedStops.findIndex(
        (s) => placesMatch(s.city, activeDest) || placesMatch(s.name, activeDest)
      );

      if (originIdx !== -1 && destIdx !== -1) {
        if (originIdx <= destIdx) {
          orderedStops = orderedStops.slice(originIdx, destIdx + 1);
        } else {
          orderedStops = orderedStops.slice(destIdx, originIdx + 1).reverse();
        }
      } else {
        if (originIdx === -1) {
          orderedStops = [
            { id: 'origin-custom', city: activeOrigin, name: `Départ · ${activeOrigin}`, subtitle: 'Agence de départ' },
            ...orderedStops,
          ];
        } else if (originIdx > 0 && destIdx === -1) {
          orderedStops = orderedStops.slice(originIdx);
        }
        if (destIdx === -1) {
          orderedStops = [
            ...orderedStops,
            { id: 'dest-custom', city: activeDest, name: `Destination · ${activeDest}`, subtitle: 'Point de destination' },
          ];
        }
      }
    } else if (orderedStops.length === 0 && activeOrigin && activeDest) {
      orderedStops = [
        { id: 'origin-direct', city: activeOrigin, name: activeOrigin, subtitle: 'Départ' },
        { id: 'dest-direct', city: activeDest, name: activeDest, subtitle: 'Destination' },
      ];
    }

    // Resolve coordinates for each stop
    const geoStops = orderedStops
      .map((s) => {
        const coords = resolveCoords(s.city) || resolveCoords(s.name);
        if (!coords) return null;
        return { ...s, coords };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    // Fallback default Madagascar corridor points if nothing configured yet
    if (geoStops.length === 0) {
      geoStops.push(
        {
          id: 'default-tana',
          city: 'Antananarivo',
          name: 'Antananarivo (Ambodivona)',
          subtitle: 'Point de départ principal',
          coords: { lat: -18.8792, lng: 47.5079 },
        },
        {
          id: 'default-toamasina',
          city: 'Toamasina',
          name: 'Hub Toamasina',
          subtitle: 'Transit portuaire',
          coords: { lat: -18.1492, lng: 49.4023 },
        },
        {
          id: 'default-mananara',
          city: 'Mananara Nord',
          name: 'Mananara Nord',
          subtitle: 'Destination corridor Est',
          coords: { lat: -16.1667, lng: 49.7667 },
        }
      );
    }

    // Determine progress & reached checkpoints when a parcel is tracked
    let activeIdx = -1;
    const reachedByEvent = new Set<number>();
    const eventByIndex = new Map<number, TrackingPublicEvent>();

    if (parcelMode && tracking) {
      // Match events (reverse chronological usually, keep latest event per node)
      for (const evt of events) {
        const matchIdx = geoStops.findIndex(
          (stop) =>
            placesMatch(stop.name, evt.checkpointName) ||
            placesMatch(stop.city, evt.checkpointName)
        );
        if (matchIdx !== -1) {
          reachedByEvent.add(matchIdx);
          if (!eventByIndex.has(matchIdx)) {
            eventByIndex.set(matchIdx, evt);
          }
        }
      }

      const currentIdx = geoStops.findIndex(
        (stop) =>
          placesMatch(stop.name, tracking.currentCheckpoint) ||
          placesMatch(stop.city, tracking.currentCheckpoint)
      );

      if (tracking.status === 'livre') {
        activeIdx = geoStops.length - 1;
      } else if (currentIdx >= 0) {
        activeIdx = currentIdx;
      } else {
        const progress = Math.max(0, Math.min(100, tracking.corridorProgress || 0));
        if (progress > 0) {
          activeIdx =
            geoStops.length > 1
              ? Math.min(geoStops.length - 1, Math.round((progress / 100) * (geoStops.length - 1)))
              : 0;
        }
      }

      if (reachedByEvent.size > 0) {
        const maxEventIdx = Math.max(...Array.from(reachedByEvent));
        if (maxEventIdx > activeIdx && tracking.status !== 'annule') {
          activeIdx = maxEventIdx;
        }
      }
    }

    const isAlert = tracking?.status === 'signale_perdu' || tracking?.status === 'annule';
    const isDelayed = tracking?.status === 'en_retard';
    const lineColor = isAlert ? '#DC2626' : isDelayed ? '#D97706' : '#047857';

    const finalNodes: ResolvedRouteNode[] = geoStops.map((stop, idx) => {
      const isOrigin = idx === 0;
      const isDestination = idx === geoStops.length - 1;
      const reached = parcelMode
        ? activeIdx >= 0
          ? idx <= activeIdx || reachedByEvent.has(idx)
          : false
        : false;
      const isCurrent = parcelMode ? idx === activeIdx && activeIdx >= 0 : false;
      return {
        id: stop.id,
        city: stop.city,
        name: stop.name,
        subtitle: stop.subtitle,
        coords: stop.coords,
        isOrigin,
        isDestination,
        reached,
        isCurrent,
        matchedEvent: eventByIndex.get(idx),
      };
    });

    return {
      routeNodes: finalNodes,
      strokeColor: lineColor,
      hasParcelActive: parcelMode,
    };
  }, [baseStops, tracking, events, fallbackOriginCity, fallbackDestCity, resolveCoords]);

  const fitMapToNodes = useCallback((map: L.Map, nodes: ResolvedRouteNode[]) => {
    if (nodes.length === 0) return;
    if (nodes.length === 1) {
      map.setView([nodes[0].coords.lat, nodes[0].coords.lng], 9, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(nodes.map((n) => [n.coords.lat, n.coords.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [46, 46], maxZoom: 11, animate: true });
  }, []);

  // Initialize Leaflet map instance once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    const map = L.map(container, {
      center: [-17.8, 48.6],
      zoom: 7,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 18,
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(container);

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Render route polylines & markers whenever routeNodes change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    if (routeNodes.length > 1) {
      const allCoords = routeNodes.map((n) => [n.coords.lat, n.coords.lng] as [number, number]);

      // Base planned corridor route (dashed slate)
      L.polyline(allCoords, {
        color: '#64748B',
        weight: 3.5,
        opacity: 0.55,
        dashArray: '7, 7',
      }).addTo(layerGroup);

      // Reached trajectory (solid colored line up to current checkpoint)
      if (hasParcelActive) {
        let lastReachedIdx = -1;
        routeNodes.forEach((n, idx) => {
          if (n.reached || n.isCurrent) lastReachedIdx = idx;
        });

        if (lastReachedIdx >= 1) {
          const reachedCoords = routeNodes
            .slice(0, lastReachedIdx + 1)
            .map((n) => [n.coords.lat, n.coords.lng] as [number, number]);

          L.polyline(reachedCoords, {
            color: strokeColor,
            weight: 5,
            opacity: 0.92,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(layerGroup);
        }
      } else {
        // Network overview solid line when no specific parcel is active
        L.polyline(allCoords, {
          color: '#047857',
          weight: 4,
          opacity: 0.85,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(layerGroup);
      }
    }

    // Add interactive markers for every checkpoint / origin / destination
    routeNodes.forEach((node, index) => {
      let icon: L.DivIcon;
      if (node.isCurrent) {
        icon = createPinIcon({
          bg: strokeColor,
          border: '#ffffff',
          size: 24,
          label: node.isDestination ? '★' : String(index + 1),
          ringColor: strokeColor,
        });
      } else if (node.isDestination) {
        icon = createPinIcon({
          bg: node.reached ? strokeColor : '#0F172A',
          border: '#ffffff',
          size: 22,
          label: 'F',
        });
      } else if (node.isOrigin) {
        icon = createPinIcon({
          bg: hasParcelActive && node.reached ? strokeColor : '#334155',
          border: '#ffffff',
          size: 20,
          label: 'D',
        });
      } else if (node.reached) {
        icon = createPinIcon({
          bg: strokeColor,
          border: '#ffffff',
          size: 16,
        });
      } else {
        icon = createPinIcon({
          bg: '#ffffff',
          border: '#64748B',
          size: 14,
        });
      }

      const roleText = node.isCurrent
        ? 'Position actuelle du colis'
        : node.isDestination
        ? hasParcelActive
          ? 'Destination du colis'
          : 'Terminus corridor'
        : node.isOrigin
        ? hasParcelActive
          ? 'Point de départ'
          : 'Départ corridor'
        : node.reached
        ? 'Point de contrôle franchi'
        : 'Point de contrôle à venir';

      const eventHtml = node.matchedEvent
        ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;font-size:11px;color:#334155;">
            <div style="font-weight:600;color:#0f172a;">${escapeHtml(node.matchedEvent.statusLabel)}</div>
            ${node.matchedEvent.note ? `<div>${escapeHtml(node.matchedEvent.note)}</div>` : ''}
            <div style="color:#64748b;margin-top:2px;">${escapeHtml(formatDateTime(node.matchedEvent.createdAt))}</div>
          </div>`
        : '';

      const popupHtml = `
        <div style="font-family:'DM Sans',sans-serif;min-width:170px;">
          <div style="font-size:11px;font-weight:600;color:${
            node.isCurrent ? strokeColor : '#475569'
          };">${escapeHtml(roleText)}</div>
          <div style="font-family:'Plus Jakarta Sans',sans-serif;font-size:13px;font-weight:700;color:#0f172a;margin-top:2px;">${escapeHtml(
            node.city
          )}</div>
          <div style="font-size:11px;color:#64748b;">${escapeHtml(node.name)}</div>
          ${eventHtml}
        </div>
      `;

      const marker = L.marker([node.coords.lat, node.coords.lng], {
        icon,
        zIndexOffset: node.isCurrent ? 900 : node.isDestination ? 500 : node.reached ? 300 : 100,
      }).addTo(layerGroup);

      marker.bindPopup(popupHtml);
    });

    // Live GPS Vehicle Markers (public zero-PII positions)
    vehicleLocations.forEach((loc) => {
      if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return;
      const bg = loc.status === 'en_route' ? '#047857' : loc.status === 'pause' ? '#D97706' : '#334155';
      const icon = L.divIcon({
        className: '',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        popupAnchor: [0, -18],
        html: `<div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
          <span style="position:absolute;inset:0;border-radius:9999px;border:2px solid ${bg};background:${bg}22;"></span>
          <div style="width:24px;height:24px;border-radius:9999px;background:${bg};border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800;">
            GPS
          </div>
        </div>`,
      });
      const speedTxt = loc.speedKmh ? `${Math.round(loc.speedKmh)} km/h` : 'À l’arrêt';
      const labelTxt = loc.vehicleLabel ? escapeHtml(loc.vehicleLabel) : 'Véhicule RN5';
      const m = L.marker([loc.lat, loc.lng], { icon, zIndexOffset: 1000 }).addTo(layerGroup);
      m.bindPopup(`
        <div style="font-family:'DM Sans',sans-serif;min-width:165px;">
          <div style="font-size:10px;font-weight:700;color:${bg};text-transform:uppercase;">Position GPS en direct</div>
          <div style="font-size:13px;font-weight:700;color:#0f172a;margin-top:2px;">${escapeHtml(loc.plateNumber)}</div>
          <div style="font-size:11px;color:#475569;">${labelTxt}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">Vitesse : ${escapeHtml(speedTxt)}</div>
          <div style="font-size:10px;color:#94a3b8;margin-top:2px;">MàJ : ${escapeHtml(formatDateTime(loc.updatedAt))}</div>
        </div>
      `);
    });

    fitMapToNodes(map, routeNodes);
    map.invalidateSize();
  }, [routeNodes, strokeColor, hasParcelActive, fitMapToNodes, vehicleLocations]);

  const currentNode = routeNodes.find((n) => n.isCurrent);
  const originNode = routeNodes[0];
  const destNode = routeNodes[routeNodes.length - 1];
  const statusLabel = tracking ? PARCEL_STATUS_META[tracking.status]?.label || tracking.statusLabel : '';

  return (
    <section
      id="carte-geographique-colis"
      className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
            <Compass className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              {tracking
                ? `Colis ${tracking.trackingCode} · ${tracking.originCity} → ${tracking.destinationCity}`
                : fallbackOriginCity && fallbackDestCity
                ? `Aperçu trajet · ${fallbackOriginCity} → ${fallbackDestCity}`
                : 'Réseau logistique Madagascar · Points de contrôle actifs'}
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
            {tracking
              ? `Carte géographique du trajet vers ${tracking.destinationCity}`
              : 'Carte géographique du corridor et des points de contrôle'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            {tracking
              ? `Mouvement actuel : ${statusLabel} (${currentNode?.city || tracking.currentCheckpoint}). Cliquez sur un repère pour voir le détail du passage.`
              : 'Recherchez un code de suivi ci-dessus pour visualiser en direct le trajet parcouru et la destination exacte de votre colis.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (mapInstanceRef.current) {
              fitMapToNodes(mapInstanceRef.current, routeNodes);
            }
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl min-h-[40px] whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Navigation className="w-3.5 h-3.5" />
          Recentrer le trajet
        </button>
      </div>

      {/* Interactive Leaflet Map Viewport */}
      <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
        <div
          ref={mapContainerRef}
          className="w-full h-[360px] sm:h-[420px] z-0"
          aria-label="Carte géographique du trajet du colis"
        />
      </div>

      {/* Clean unboxed route summary & legend strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
        <div className="space-y-0.5">
          <div className="text-slate-500">Départ</div>
          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>{tracking?.originCity || originNode?.city || '—'}</span>
          </div>
        </div>
        <div className="space-y-0.5">
          <div className="text-slate-500">Position relevée sur les points de contrôle</div>
          <div className="font-semibold text-slate-900 tabular-nums">
            {tracking
              ? `${currentNode?.city || tracking.currentCheckpoint} (${tracking.corridorProgress}%)`
              : `${routeNodes.length} point(s) de contrôle sur la carte`}
          </div>
        </div>
        <div className="space-y-0.5">
          <div className="text-slate-500">Destination du colis</div>
          <div className="font-semibold text-emerald-800">
            {tracking?.destinationCity || destNode?.city || '—'}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-slate-700 inline-block" />
          Départ (D)
        </span>
        <span className="inline-flex items-center gap-2">
          <span
            className="w-3 h-3 rounded-full inline-block"
            style={{ backgroundColor: strokeColor }}
          />
          Trajet parcouru &amp; position actuelle
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-white border-2 border-slate-500 inline-block" />
          Points de contrôle restants
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-full bg-slate-900 inline-block" />
          Destination finale (F)
        </span>
        {vehicleLocations.length > 0 && (
          <span className="inline-flex items-center gap-2 text-emerald-800 font-semibold">
            <span className="w-3 h-3 rounded-full bg-emerald-700 inline-block" />
            {vehicleLocations.length} véhicule(s) GPS en direct
          </span>
        )}
      </div>
    </section>
  );
}
