export interface GeoLatLng {
  lat: number;
  lng: number;
}

export interface MadagascarPlace {
  name: string;
  region?: string;
  coords: GeoLatLng;
  aliases?: string[];
  source: 'builtin' | 'osm';
}

const RAW_MADAGASCAR_PLACES: Array<Omit<MadagascarPlace, 'source'>> = [
  { name: 'Ambalavao', region: 'Haute Matsiatra', coords: { lat: -21.8333, lng: 46.9333 } },
  { name: 'Ambanja', region: 'Diana', coords: { lat: -13.6833, lng: 48.45 } },
  { name: 'Ambato-Boeny', region: 'Boeny', coords: { lat: -16.4667, lng: 46.7167 }, aliases: ['ambatoboeny'] },
  { name: 'Ambatofinandrahana', region: 'Amoron’i Mania', coords: { lat: -20.55, lng: 46.8 } },
  { name: 'Ambatolampy', region: 'Vakinankaratra', coords: { lat: -19.3833, lng: 47.4167 } },
  { name: 'Ambatondrazaka', region: 'Alaotra-Mangoro', coords: { lat: -17.8333, lng: 48.4167 } },
  { name: 'Ambilobe', region: 'Diana', coords: { lat: -13.2, lng: 49.05 } },
  { name: 'Amboasary-Sud', region: 'Anosy', coords: { lat: -25.0333, lng: 46.3833 }, aliases: ['amboasary'] },
  { name: 'Ambodivona (Antananarivo)', region: 'Analamanga', coords: { lat: -18.898, lng: 47.526 }, aliases: ['ambodivona'] },
  { name: 'Ambohimahasoa', region: 'Haute Matsiatra', coords: { lat: -21.1, lng: 47.2167 } },
  { name: 'Ambositra', region: 'Amoron’i Mania', coords: { lat: -20.5303, lng: 47.2434 } },
  { name: 'Ambovombe', region: 'Androy', coords: { lat: -25.1667, lng: 46.0833 } },
  { name: 'Ampanihy', region: 'Atsimo-Andrefana', coords: { lat: -24.7, lng: 44.75 } },
  { name: 'Amparafaravola', region: 'Alaotra-Mangoro', coords: { lat: -17.5833, lng: 48.2167 } },
  { name: 'Analalava', region: 'Sofia', coords: { lat: -14.6333, lng: 47.75 } },
  { name: 'Andapa', region: 'Sava', coords: { lat: -14.65, lng: 49.65 } },
  { name: 'Andilamena', region: 'Alaotra-Mangoro', coords: { lat: -17.0167, lng: 48.5833 } },
  { name: 'Anjozorobe', region: 'Analamanga', coords: { lat: -18.4, lng: 47.8667 } },
  { name: 'Ankazobe', region: 'Analamanga', coords: { lat: -18.3167, lng: 47.1167 } },
  { name: 'Anosibe An’ala', region: 'Alaotra-Mangoro', coords: { lat: -19.4333, lng: 48.2 }, aliases: ['anosibe an ala'] },
  { name: 'Antalaha', region: 'Sava', coords: { lat: -14.9003, lng: 50.2788 } },
  { name: 'Antanambe', region: 'Analanjirofo', coords: { lat: -16.4333, lng: 49.85 } },
  { name: 'Antananarivo', region: 'Analamanga', coords: { lat: -18.8792, lng: 47.5079 }, aliases: ['tana', 'analakely', 'ivato', 'anosy'] },
  { name: 'Antanifotsy', region: 'Vakinankaratra', coords: { lat: -19.65, lng: 47.3167 } },
  { name: 'Antsalova', region: 'Melaky', coords: { lat: -18.6667, lng: 44.6167 } },
  { name: 'Antsirabe', region: 'Vakinankaratra', coords: { lat: -19.8659, lng: 47.0333 } },
  { name: 'Antsiranana', region: 'Diana', coords: { lat: -12.2787, lng: 49.2917 }, aliases: ['diego suarez', 'diego-suarez', 'diego'] },
  { name: 'Antsohihy', region: 'Sofia', coords: { lat: -14.8796, lng: 47.9875 } },
  { name: 'Arivonimamo', region: 'Itasy', coords: { lat: -19.0167, lng: 47.1833 } },
  { name: 'Bealanana', region: 'Sofia', coords: { lat: -14.5333, lng: 48.7333 } },
  { name: 'Befandriana-Nord', region: 'Sofia', coords: { lat: -15.2667, lng: 48.5333 }, aliases: ['befandriana nord'] },
  { name: 'Bekily', region: 'Androy', coords: { lat: -24.2167, lng: 45.3167 } },
  { name: 'Belo-sur-Tsiribihina', region: 'Menabe', coords: { lat: -19.7, lng: 44.55 }, aliases: ['belo sur tsiribihina'] },
  { name: 'Benenitra', region: 'Atsimo-Andrefana', coords: { lat: -23.45, lng: 45.0833 } },
  { name: 'Beroroha', region: 'Atsimo-Andrefana', coords: { lat: -21.6667, lng: 45.1667 } },
  { name: 'Besalampy', region: 'Melaky', coords: { lat: -16.75, lng: 44.4833 } },
  { name: 'Betafo', region: 'Vakinankaratra', coords: { lat: -19.8333, lng: 46.85 } },
  { name: 'Betioky-Sud', region: 'Atsimo-Andrefana', coords: { lat: -23.7167, lng: 44.3833 }, aliases: ['betioky'] },
  { name: 'Betroka', region: 'Anosy', coords: { lat: -23.2667, lng: 46.1 } },
  { name: 'Brickaville', region: 'Atsinanana', coords: { lat: -18.8214, lng: 49.0706 }, aliases: ['vohibinany'] },
  { name: 'Fandriana', region: 'Amoron’i Mania', coords: { lat: -20.2333, lng: 47.3833 } },
  { name: 'Farafangana', region: 'Atsimo-Atsinanana', coords: { lat: -22.8167, lng: 47.8333 } },
  { name: 'Faratsiho', region: 'Vakinankaratra', coords: { lat: -19.4, lng: 46.95 } },
  { name: 'Fenoarivo-Atsinanana', region: 'Analanjirofo', coords: { lat: -17.35, lng: 49.4167 }, aliases: ['fenerive est', 'fenerive-est', 'fenerive', 'fenoarivo atsinanana'] },
  { name: 'Fenoarivobe', region: 'Bongolava', coords: { lat: -18.45, lng: 46.5667 } },
  { name: 'Fianarantsoa', region: 'Haute Matsiatra', coords: { lat: -21.4527, lng: 47.0857 } },
  { name: 'Foulpointe', region: 'Atsinanana', coords: { lat: -17.6844, lng: 49.5083 }, aliases: ['mahavelona'] },
  { name: 'Ifanadiana', region: 'Vatovavy', coords: { lat: -21.3, lng: 47.6333 } },
  { name: 'Ihosy', region: 'Ihorombe', coords: { lat: -22.4, lng: 46.1333 } },
  { name: 'Ikalamavony', region: 'Haute Matsiatra', coords: { lat: -21.15, lng: 46.5833 } },
  { name: 'Ikongo', region: 'Fitovinany', coords: { lat: -21.8833, lng: 47.4333 } },
  { name: 'Ivohibe', region: 'Ihorombe', coords: { lat: -22.4833, lng: 46.8833 } },
  { name: 'Maevatanana', region: 'Betsiboka', coords: { lat: -16.95, lng: 46.8333 } },
  { name: 'Mahabo', region: 'Menabe', coords: { lat: -20.3833, lng: 44.6667 } },
  { name: 'Mahajanga', region: 'Boeny', coords: { lat: -15.7167, lng: 46.3167 }, aliases: ['majunga'] },
  { name: 'Mahanoro', region: 'Atsinanana', coords: { lat: -19.9, lng: 48.8 } },
  { name: 'Maintirano', region: 'Melaky', coords: { lat: -18.0667, lng: 44.0167 } },
  { name: 'Mampikony', region: 'Sofia', coords: { lat: -16.1, lng: 47.6333 } },
  { name: 'Manakara', region: 'Fitovinany', coords: { lat: -22.1333, lng: 48.0167 } },
  { name: 'Mananara Nord', region: 'Analanjirofo', coords: { lat: -16.1667, lng: 49.7667 }, aliases: ['mananara-nord', 'mananara'] },
  { name: 'Manandriana', region: 'Amoron’i Mania', coords: { lat: -20.2333, lng: 47.0833 } },
  { name: 'Mananjary', region: 'Vatovavy', coords: { lat: -21.2167, lng: 48.3333 } },
  { name: 'Mandritsara', region: 'Sofia', coords: { lat: -15.8333, lng: 48.8167 } },
  { name: 'Manja', region: 'Menabe', coords: { lat: -21.4333, lng: 44.3333 } },
  { name: 'Manjakandriana', region: 'Analamanga', coords: { lat: -18.9167, lng: 47.8 } },
  { name: 'Manompana', region: 'Analanjirofo', coords: { lat: -16.6833, lng: 49.7333 } },
  { name: 'Maroantsetra', region: 'Analanjirofo', coords: { lat: -15.4369, lng: 49.7387 } },
  { name: 'Marolambo', region: 'Atsinanana', coords: { lat: -20.05, lng: 48.1333 } },
  { name: 'Marovoay', region: 'Boeny', coords: { lat: -16.1167, lng: 46.6333 } },
  { name: 'Miandrivazo', region: 'Menabe', coords: { lat: -19.5167, lng: 45.4667 } },
  { name: 'Miarinarivo', region: 'Itasy', coords: { lat: -18.95, lng: 46.9 } },
  { name: 'Midongy-Sud', region: 'Atsimo-Atsinanana', coords: { lat: -23.5833, lng: 47.0167 }, aliases: ['midongy'] },
  { name: 'Mitsinjo', region: 'Boeny', coords: { lat: -16.0, lng: 45.8667 } },
  { name: 'Morafenobe', region: 'Melaky', coords: { lat: -17.85, lng: 44.9167 } },
  { name: 'Moramanga', region: 'Alaotra-Mangoro', coords: { lat: -18.9494, lng: 48.23 } },
  { name: 'Morombe', region: 'Atsimo-Andrefana', coords: { lat: -21.7333, lng: 43.3667 } },
  { name: 'Morondava', region: 'Menabe', coords: { lat: -20.2833, lng: 44.2833 } },
  { name: 'Nosy Be', region: 'Diana', coords: { lat: -13.3333, lng: 48.25 }, aliases: ['hell ville', 'hell-ville'] },
  { name: 'Nosy Varika', region: 'Vatovavy', coords: { lat: -20.5833, lng: 48.5333 } },
  { name: 'Port-Bergé', region: 'Sofia', coords: { lat: -15.5667, lng: 47.6167 }, aliases: ['boriziny', 'port berge'] },
  { name: 'Ranohira (Isalo)', region: 'Ihorombe', coords: { lat: -22.55, lng: 45.4167 }, aliases: ['ranohira', 'isalo'] },
  { name: 'Sainte-Marie', region: 'Analanjirofo', coords: { lat: -16.9833, lng: 49.85 }, aliases: ['sainte marie', 'ambodifotatra', 'nosy boraha'] },
  { name: 'Sakaraha', region: 'Atsimo-Andrefana', coords: { lat: -22.9, lng: 44.5333 } },
  { name: 'Sambava', region: 'Sava', coords: { lat: -14.2667, lng: 50.1667 } },
  { name: 'Soalala', region: 'Boeny', coords: { lat: -16.1, lng: 45.3333 } },
  { name: 'Soanierana-Ivongo', region: 'Analanjirofo', coords: { lat: -16.9167, lng: 49.5833 }, aliases: ['soanierana ivongo', 'ivongo'] },
  { name: 'Soavinandriana', region: 'Itasy', coords: { lat: -19.1667, lng: 46.7333 } },
  { name: 'Tambohorano', region: 'Melaky', coords: { lat: -17.5, lng: 43.95 } },
  { name: 'Taolagnaro (Fort-Dauphin)', region: 'Anosy', coords: { lat: -25.0325, lng: 46.9903 }, aliases: ['tolagnaro', 'taolagnaro', 'fort dauphin', 'fort-dauphin'] },
  { name: 'Toamasina', region: 'Atsinanana', coords: { lat: -18.1492, lng: 49.4023 }, aliases: ['tamatave'] },
  { name: 'Toliara', region: 'Atsimo-Andrefana', coords: { lat: -23.35, lng: 43.6667 }, aliases: ['tulear'] },
  { name: 'Tsaratanana', region: 'Betsiboka', coords: { lat: -16.7833, lng: 47.65 } },
  { name: 'Tsihombe', region: 'Androy', coords: { lat: -25.3, lng: 45.4833 } },
  { name: 'Tsiroanomandidy', region: 'Bongolava', coords: { lat: -18.7667, lng: 46.0333 } },
  { name: 'Vangaindrano', region: 'Atsimo-Atsinanana', coords: { lat: -23.35, lng: 47.6 } },
  { name: 'Vatomandry', region: 'Atsinanana', coords: { lat: -19.3333, lng: 48.9833 } },
  { name: 'Vavatenina', region: 'Analanjirofo', coords: { lat: -17.4667, lng: 49.2 } },
  { name: 'Vohémar', region: 'Sava', coords: { lat: -13.35, lng: 50.0 }, aliases: ['vohemar', 'iharana'] },
  { name: 'Vohipeno', region: 'Fitovinany', coords: { lat: -22.35, lng: 47.8333 } },
  { name: 'Vondrozo', region: 'Atsimo-Atsinanana', coords: { lat: -22.8167, lng: 47.2833 } },
];

export const BUILTIN_MADAGASCAR_PLACES: MadagascarPlace[] = RAW_MADAGASCAR_PLACES.map(
  (p): MadagascarPlace => ({
    ...p,
    source: 'builtin',
  })
).sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

const runtimeOsmPlaces = new Map<string, MadagascarPlace>();
const negativeGeocodeCache = new Set<string>();

export function normalizePlaceKey(value: string | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function registerOsmPlace(place: Omit<MadagascarPlace, 'source'>): MadagascarPlace {
  const key = normalizePlaceKey(place.name);
  const entry: MadagascarPlace = { ...place, source: 'osm' };
  if (key) {
    runtimeOsmPlaces.set(key, entry);
  }
  return entry;
}

export function getAllAlphabeticalPlaces(): MadagascarPlace[] {
  const byKey = new Map<string, MadagascarPlace>();
  for (const p of BUILTIN_MADAGASCAR_PLACES) {
    byKey.set(normalizePlaceKey(p.name), p);
  }
  for (const [k, p] of runtimeOsmPlaces.entries()) {
    if (!byKey.has(k)) {
      byKey.set(k, p);
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
  );
}

export function lookupKnownPlaceCoords(placeName: string | undefined): GeoLatLng | null {
  const norm = normalizePlaceKey(placeName);
  if (!norm) return null;

  const osmDirect = runtimeOsmPlaces.get(norm);
  if (osmDirect) return osmDirect.coords;

  for (const p of BUILTIN_MADAGASCAR_PLACES) {
    const candidates = [p.name, ...(p.aliases || [])].map(normalizePlaceKey);
    for (const key of candidates) {
      if (key && (norm === key || norm.includes(key) || key.includes(norm))) {
        return p.coords;
      }
    }
  }

  for (const p of runtimeOsmPlaces.values()) {
    const pNorm = normalizePlaceKey(p.name);
    if (pNorm && (norm === pNorm || norm.includes(pNorm) || pNorm.includes(norm))) {
      return p.coords;
    }
  }

  return null;
}

export async function searchOsmMadagascarPlaces(query: string): Promise<MadagascarPlace[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=mg&addressdetails=1&accept-language=fr&limit=20&q=${encodeURIComponent(
    `${trimmed}, Madagascar`
  )}`;

  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const raw = (await res.json()) as Array<{
      lat?: string;
      lon?: string;
      name?: string;
      display_name?: string;
      address?: {
        city?: string;
        town?: string;
        village?: string;
        municipality?: string;
        suburb?: string;
        state?: string;
        region?: string;
      };
    }>;

    const results: MadagascarPlace[] = [];
    const seenKeys = new Set<string>();

    for (const item of raw) {
      const lat = item.lat ? Number.parseFloat(item.lat) : NaN;
      const lng = item.lon ? Number.parseFloat(item.lon) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const label =
        item.name?.trim() ||
        item.address?.city ||
        item.address?.town ||
        item.address?.village ||
        item.address?.municipality ||
        item.display_name?.split(',')[0]?.trim();

      if (!label) continue;
      const key = normalizePlaceKey(label);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);

      const region = item.address?.state || item.address?.region;
      const registered = registerOsmPlace({
        name: label,
        ...(region ? { region } : {}),
        coords: { lat, lng },
      });
      results.push(registered);
    }

    return results.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  } catch {
    return [];
  }
}

export async function geocodeMissingPlace(placeName: string): Promise<GeoLatLng | null> {
  const existing = lookupKnownPlaceCoords(placeName);
  if (existing) return existing;

  const key = normalizePlaceKey(placeName);
  if (!key || negativeGeocodeCache.has(key)) return null;

  const found = await searchOsmMadagascarPlaces(placeName);
  const matched =
    found.find((p) => {
      const pk = normalizePlaceKey(p.name);
      return pk === key || pk.includes(key) || key.includes(pk);
    }) || found[0];

  if (matched) {
    return matched.coords;
  }

  negativeGeocodeCache.add(key);
  return null;
}
