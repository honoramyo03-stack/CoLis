import {
  Agency,
  Checkpoint,
  PARCEL_STATUS_META,
  Parcel,
  ParcelEvent,
  ParcelStatus,
} from '../types/logistics';
import { lookupKnownPlaceCoords, normalizePlaceKey } from './madagascarPlaces';

export interface BaseCorridorStop {
  id: string;
  name: string;
  city: string;
  subtitle?: string;
  agencyId?: string;
  order: number;
}

export interface TransitStopItem extends BaseCorridorStop {
  index: number;
  isOrigin: boolean;
  isDestination: boolean;
  isCurrent: boolean;
  isPassed: boolean;
  isSelectable: boolean;
}

export interface ParcelTransitRouteResult {
  stops: TransitStopItem[];
  maxReachedIdx: number;
  currentIdx: number;
  defaultStop: TransitStopItem | null;
}

export function stripAgencyPrefix(label: string | undefined): string {
  return (label || '')
    .replace(/^(Agence|Hub|Relais|Point)\s+/i, '')
    .split(/[—(]/)[0]
    .trim();
}

export function transitPlacesMatch(a: string | undefined, b: string | undefined): boolean {
  const na = normalizePlaceKey(a);
  const nb = normalizePlaceKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;

  const sa = normalizePlaceKey(stripAgencyPrefix(a));
  const sb = normalizePlaceKey(stripAgencyPrefix(b));
  if (sa && sb && (sa === sb || (sa.length >= 4 && sb.length >= 4 && (sa.includes(sb) || sb.includes(sa))))) {
    return true;
  }

  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }

  const ca = lookupKnownPlaceCoords(sa || na);
  const cb = lookupKnownPlaceCoords(sb || nb);
  if (ca && cb) {
    return Math.abs(ca.lat - cb.lat) < 0.08 && Math.abs(ca.lng - cb.lng) < 0.08;
  }
  return false;
}

export function buildMergedCorridorStops(
  agencies: Agency[],
  checkpoints: Checkpoint[]
): BaseCorridorStop[] {
  const activeAgencies = agencies
    .filter((a) => a.isActive !== false && !a.isBlocked)
    .sort((a, b) => (a.corridorOrder || 1) - (b.corridorOrder || 1));

  const activeCheckpoints = checkpoints
    .filter((c) => c.isActive !== false)
    .sort((a, b) => (a.order || 1) - (b.order || 1));

  const stops: BaseCorridorStop[] = [];

  for (const cp of activeCheckpoints) {
    const matchedAgency = activeAgencies.find(
      (ag) =>
        (cp.agencyId && ag.id === cp.agencyId) ||
        transitPlacesMatch(cp.city, ag.city) ||
        transitPlacesMatch(cp.name, ag.name)
    );
    stops.push({
      id: cp.id,
      name: cp.name,
      city: cp.city || stripAgencyPrefix(cp.name),
      subtitle: cp.subtitle,
      agencyId: cp.agencyId || matchedAgency?.id,
      order: cp.order || stops.length + 1,
    });
  }

  for (const ag of activeAgencies) {
    const alreadyPresent = stops.some(
      (s) =>
        (s.agencyId && s.agencyId === ag.id) ||
        transitPlacesMatch(s.city, ag.city) ||
        transitPlacesMatch(s.name, ag.name)
    );
    if (!alreadyPresent) {
      stops.push({
        id: ag.id,
        name: ag.name,
        city: ag.city || stripAgencyPrefix(ag.name),
        subtitle: ag.address || ag.city,
        agencyId: ag.id,
        order: (ag.corridorOrder || stops.length + 1) * 10,
      });
    }
  }

  if (stops.length === 0) {
    return [
      { id: 'cp-tana', name: 'Antananarivo (Ambodivona)', city: 'Antananarivo', order: 1 },
      { id: 'cp-toamasina', name: 'Hub Toamasina', city: 'Toamasina', order: 2 },
      { id: 'cp-soanierana', name: 'Soanierana-Ivongo', city: 'Soanierana-Ivongo', order: 3 },
      { id: 'cp-mananara', name: 'Mananara Nord', city: 'Mananara Nord', order: 4 },
    ];
  }

  return stops.sort((a, b) => a.order - b.order);
}

function findStopIndex(
  stops: BaseCorridorStop[],
  agencyId?: string,
  placeLabel?: string
): number {
  if (agencyId) {
    const byId = stops.findIndex((s) => s.agencyId === agencyId || s.id === agencyId);
    if (byId !== -1) return byId;
  }
  if (placeLabel) {
    const byPlace = stops.findIndex(
      (s) => transitPlacesMatch(s.city, placeLabel) || transitPlacesMatch(s.name, placeLabel)
    );
    if (byPlace !== -1) return byPlace;
  }
  return -1;
}

export function buildRoutePreviewStops(
  originAgency: Agency | undefined,
  destinationAgency: Agency | undefined,
  agencies: Agency[],
  checkpoints: Checkpoint[]
): BaseCorridorStop[] {
  if (!originAgency || !destinationAgency) return [];
  const base = buildMergedCorridorStops(agencies, checkpoints);
  const originIdx = findStopIndex(base, originAgency.id, originAgency.city || originAgency.name);
  const destIdx = findStopIndex(base, destinationAgency.id, destinationAgency.city || destinationAgency.name);

  if (originIdx !== -1 && destIdx !== -1) {
    if (originIdx <= destIdx) {
      return base.slice(originIdx, destIdx + 1);
    }
    return base.slice(destIdx, originIdx + 1).reverse();
  }

  const result: BaseCorridorStop[] = [];
  if (originIdx === -1) {
    result.push({
      id: originAgency.id,
      name: originAgency.name,
      city: originAgency.city || stripAgencyPrefix(originAgency.name),
      agencyId: originAgency.id,
      order: 0,
    });
  } else {
    result.push(...base.slice(originIdx));
  }

  if (destIdx === -1) {
    if (originAgency.id !== destinationAgency.id) {
      result.push({
        id: destinationAgency.id,
        name: destinationAgency.name,
        city: destinationAgency.city || stripAgencyPrefix(destinationAgency.name),
        agencyId: destinationAgency.id,
        order: 999,
      });
    }
  } else if (originIdx === -1) {
    result.push(...base.slice(0, destIdx + 1));
  }

  return result;
}

export function buildParcelTransitRoute(
  parcel: Parcel,
  agencies: Agency[],
  checkpoints: Checkpoint[],
  events: ParcelEvent[] = []
): ParcelTransitRouteResult {
  const baseStops = buildMergedCorridorStops(agencies, checkpoints);

  const originIdx = findStopIndex(baseStops, parcel.originAgencyId, parcel.originAgencyName);
  const destIdx = findStopIndex(baseStops, parcel.destinationAgencyId, parcel.destinationAgencyName);

  let ordered: BaseCorridorStop[] = [];
  if (originIdx !== -1 && destIdx !== -1) {
    if (originIdx <= destIdx) {
      ordered = baseStops.slice(originIdx, destIdx + 1);
    } else {
      ordered = baseStops.slice(destIdx, originIdx + 1).reverse();
    }
  } else {
    const startList = originIdx !== -1 ? baseStops.slice(originIdx) : baseStops;
    ordered = [...startList];
    if (originIdx === -1) {
      ordered.unshift({
        id: parcel.originAgencyId || 'origin-stop',
        name: parcel.originAgencyName,
        city: stripAgencyPrefix(parcel.originAgencyName) || parcel.originAgencyName,
        agencyId: parcel.originAgencyId,
        order: 0,
      });
    }
    if (destIdx === -1) {
      const destCity = stripAgencyPrefix(parcel.destinationAgencyName) || parcel.destinationAgencyName;
      const alreadyLast =
        ordered.length > 0 &&
        (ordered[ordered.length - 1].agencyId === parcel.destinationAgencyId ||
          transitPlacesMatch(ordered[ordered.length - 1].city, destCity));
      if (!alreadyLast) {
        ordered.push({
          id: parcel.destinationAgencyId || 'dest-stop',
          name: parcel.destinationAgencyName,
          city: destCity,
          agencyId: parcel.destinationAgencyId,
          order: 999,
        });
      }
    }
  }

  // Deduplicate if origin == destination or duplicate adjacent cities
  const deduped: BaseCorridorStop[] = [];
  for (const s of ordered) {
    const dup = deduped.some(
      (existing) =>
        (s.agencyId && existing.agencyId && s.agencyId === existing.agencyId) ||
        transitPlacesMatch(existing.city, s.city)
    );
    if (!dup) deduped.push(s);
  }
  if (deduped.length === 0) {
    deduped.push({
      id: parcel.originAgencyId || 'origin-stop',
      name: parcel.originAgencyName,
      city: stripAgencyPrefix(parcel.originAgencyName) || 'Départ',
      agencyId: parcel.originAgencyId,
      order: 1,
    });
  }

  // Determine reached stop indices from parcel state + event history
  let maxReachedIdx = 0;
  let currentIdx = findStopIndex(deduped, parcel.currentAgencyId, parcel.currentAgencyName);
  if (currentIdx !== -1) {
    maxReachedIdx = Math.max(maxReachedIdx, currentIdx);
  }

  for (const ev of events) {
    let evIdx = findStopIndex(deduped, ev.agencyId, ev.checkpointName || ev.agencyName);
    if (evIdx === -1 && ev.newStatus === 'arrive_toamasina') {
      evIdx = findStopIndex(deduped, undefined, 'Toamasina');
    }
    if (
      evIdx === -1 &&
      (ev.newStatus === 'arrive_agence' || ev.newStatus === 'en_livraison' || ev.newStatus === 'livre')
    ) {
      evIdx = deduped.length - 1;
    }
    if (evIdx !== -1) {
      maxReachedIdx = Math.max(maxReachedIdx, evIdx);
    }
  }

  if (parcel.status === 'arrive_toamasina') {
    const tmmIdx = findStopIndex(deduped, undefined, 'Toamasina');
    if (tmmIdx !== -1) maxReachedIdx = Math.max(maxReachedIdx, tmmIdx);
  } else if (parcel.status === 'en_route_mananara') {
    const tmmIdx = findStopIndex(deduped, undefined, 'Toamasina');
    if (tmmIdx !== -1) maxReachedIdx = Math.max(maxReachedIdx, tmmIdx);
  } else if (
    parcel.status === 'arrive_agence' ||
    parcel.status === 'en_livraison' ||
    parcel.status === 'livre'
  ) {
    maxReachedIdx = deduped.length - 1;
  }

  if (currentIdx === -1) {
    currentIdx = maxReachedIdx;
  }

  const isClosed = parcel.status === 'livre' || parcel.status === 'annule';
  const hasLeftOrigin =
    parcel.status !== 'enregistre' && parcel.status !== 'en_attente_depart';

  const stops: TransitStopItem[] = deduped.map((s, idx) => {
    const isOrigin = idx === 0;
    const isDestination = idx === deduped.length - 1;
    let isPassed = false;

    if (isClosed) {
      isPassed = true;
    } else if (idx < maxReachedIdx) {
      isPassed = true;
    } else if (idx === maxReachedIdx) {
      if (idx === 0) {
        isPassed = hasLeftOrigin && deduped.length > 1;
      } else if (!isDestination) {
        // Intermediate stop already reached/pointed cannot be re-selected
        isPassed = true;
      }
    }

    return {
      ...s,
      index: idx,
      isOrigin,
      isDestination,
      isCurrent: idx === currentIdx,
      isPassed,
      isSelectable: !isPassed,
    };
  });

  const defaultStop =
    stops.find((s) => s.isSelectable) || stops[stops.length - 1] || null;

  return {
    stops,
    maxReachedIdx,
    currentIdx,
    defaultStop,
  };
}

export function matchesPassedTransitStop(
  rawInput: string,
  stops: TransitStopItem[]
): TransitStopItem | null {
  const clean = normalizePlaceKey(rawInput);
  if (clean.length < 2) return null;

  for (const stop of stops) {
    if (!stop.isPassed) continue;
    const normCity = normalizePlaceKey(stop.city);
    const normName = normalizePlaceKey(stop.name);
    const normShort = normalizePlaceKey(stripAgencyPrefix(stop.name));

    if (
      clean === normCity ||
      clean === normName ||
      (normShort && clean === normShort) ||
      (clean.length >= 4 &&
        ((normCity && (normCity.includes(clean) || clean.includes(normCity))) ||
          (normShort && (normShort.includes(clean) || clean.includes(normShort)))))
    ) {
      return stop;
    }
  }
  return null;
}

export function resolveAgentNextAction(
  parcel: Parcel,
  selectedPoint: { name: string; city: string; isOrigin?: boolean; isDestination?: boolean } | null
): { nextStatus: ParcelStatus; label: string; defaultNote: string } {
  const cityLabel = selectedPoint?.city || stripAgencyPrefix(selectedPoint?.name) || 'Prochain arrêt';

  if (parcel.status === 'enregistre') {
    return {
      nextStatus: 'en_attente_depart',
      label: 'Préparer au chargement',
      defaultNote: PARCEL_STATUS_META.en_attente_depart.label,
    };
  }

  if (parcel.status === 'en_attente_depart') {
    return {
      nextStatus: 'en_transit',
      label:
        selectedPoint && !selectedPoint.isOrigin
          ? `Valider départ vers ${cityLabel}`
          : 'Valider départ véhicule',
      defaultNote:
        selectedPoint && !selectedPoint.isOrigin
          ? `Départ validé vers ${cityLabel}`
          : PARCEL_STATUS_META.en_transit.label,
    };
  }

  if (parcel.status === 'arrive_agence') {
    return {
      nextStatus: 'en_livraison',
      label: 'Remettre au livreur',
      defaultNote: PARCEL_STATUS_META.en_livraison.label,
    };
  }

  if (parcel.status === 'en_livraison') {
    return {
      nextStatus: 'livre',
      label: 'Confirmer livraison finale',
      defaultNote: PARCEL_STATUS_META.livre.label,
    };
  }

  // En transit / intermediate hubs / retard
  if (selectedPoint?.isDestination) {
    return {
      nextStatus: 'arrive_agence',
      label: `Pointer arrivée à ${cityLabel}`,
      defaultNote: `Arrivé à destination (${cityLabel})`,
    };
  }

  if (transitPlacesMatch(cityLabel, 'Toamasina')) {
    return {
      nextStatus: 'arrive_toamasina',
      label: `Pointer passage à ${cityLabel}`,
      defaultNote: `Passage / arrivée hub ${cityLabel}`,
    };
  }

  const destMatchesMananara = transitPlacesMatch(parcel.destinationAgencyName, 'Mananara');
  const nextStatus: ParcelStatus =
    parcel.status === 'arrive_toamasina' && destMatchesMananara
      ? 'en_route_mananara'
      : 'en_transit';

  return {
    nextStatus,
    label: `Pointer passage à ${cityLabel}`,
    defaultNote: `Passage enregistré à ${cityLabel}`,
  };
}
