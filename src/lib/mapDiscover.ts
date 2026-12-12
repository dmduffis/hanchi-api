import { ethnicitiesFromYelp } from "./ethnicities";
import { prisma } from "./prisma";
import {
  formatYelpAddress,
  formatYelpCategory,
  searchYelpBusinesses,
  type YelpBusiness,
} from "./yelp";

/** Matches the widest radius the map asks for while panning. */
const YELP_MAX_VIEW_METERS = 40_000;
/** Keep a wide map to restaurants around the camera, not a whole metro. */
const YELP_SEARCH_CAP_METERS = 8_000;
const YELP_TIMEOUT_MS = 3_000;
const YELP_LIMIT = 20;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
const DISCOVER_CAP = 30;
const SAME_PLACE_METERS = 120;

type CacheEntry = {
  at: number;
  businesses: YelpBusiness[];
};

const yelpCache = new Map<string, CacheEntry>();

export type KnownMapPlace = {
  id: string;
  name: string;
  yelpId?: string | null;
  location?: { coordinates?: [number, number] } | null;
};

export type DiscoveredPlace = {
  id: string;
  communityId: null;
  name: string;
  category: string;
  address: string | null;
  hours: null;
  location: { type: "Point"; coordinates: [number, number] };
  yelpId: string | null;
  rating: number | null;
  priceLevel: string | null;
  imageUrl: string | null;
  yelpUrl: string | null;
  ethnicities: string[];
  distanceMeters: number;
  /** Not a row in Poi. The map can still draw it. */
  stored: false;
  /** How many people recommended this spot, when it came from recommendations. */
  recommendCount?: number;
};

function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function coordOf(place: KnownMapPlace): { lat: number; lng: number } | null {
  const coords = place.location?.coordinates;
  if (!coords || coords.length < 2) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function yelpCacheKey(lat: number, lng: number, radius: number): string {
  const bucket = radius < 2000 ? 1500 : radius < 4000 ? 3000 : 5000;
  return `${lat.toFixed(2)}:${lng.toFixed(2)}:${bucket}`;
}

function rememberYelp(key: string, businesses: YelpBusiness[]) {
  if (yelpCache.size >= CACHE_MAX) {
    const oldest = yelpCache.keys().next().value;
    if (oldest) yelpCache.delete(oldest);
  }
  yelpCache.set(key, { at: Date.now(), businesses });
}

async function yelpNear(
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<YelpBusiness[]> {
  if (radiusMeters > YELP_MAX_VIEW_METERS) return [];
  const radius = Math.min(Math.max(radiusMeters, 800), YELP_SEARCH_CAP_METERS);
  const key = yelpCacheKey(lat, lng, radius);
  const hit = yelpCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.businesses;

  const search = searchYelpBusinesses({
    latitude: lat,
    longitude: lng,
    radiusMeters: radius,
    limit: YELP_LIMIT,
  })
    .then((businesses) => {
      rememberYelp(key, businesses);
      return businesses;
    })
    .catch((err: unknown) => {
      console.warn("map discover skipped Yelp", err);
      return [] as YelpBusiness[];
    });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<YelpBusiness[]>((resolve) => {
    timer = setTimeout(() => resolve([]), YELP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([search, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type PlaceSeed = {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  ethnicities: string[];
  yelpId: string | null;
  category: string;
  rating: number | null;
  priceLevel: string | null;
  imageUrl: string | null;
  yelpUrl: string | null;
  recommendCount: number;
};

function tooClose(
  lat: number,
  lng: number,
  name: string,
  places: { latitude: number; longitude: number; name: string }[],
): boolean {
  const key = nameKey(name);
  return places.some(
    (place) =>
      nameKey(place.name) === key &&
      distanceMeters(lat, lng, place.latitude, place.longitude) < SAME_PLACE_METERS,
  );
}

/**
 * Ethnic restaurants in view that are not stored POIs.
 * Includes places people recommended outside an enclave, plus a live
 * lookup so panning the map can show a nearby ethnic restaurant either way.
 */
export async function discoverMapPlaces(opts: {
  lat: number;
  lng: number;
  radiusMeters: number;
  existing: KnownMapPlace[];
}): Promise<DiscoveredPlace[]> {
  const latPad = opts.radiusMeters / 111_320;
  const lngScale = Math.max(Math.cos((opts.lat * Math.PI) / 180), 0.2);
  const lngPad = opts.radiusMeters / (111_320 * lngScale);

  const [recommendations, businesses] = await Promise.all([
    prisma.recommendation.findMany({
      where: {
        poiId: null,
        status: { in: ["pending", "accepted"] },
        latitude: { gte: opts.lat - latPad, lte: opts.lat + latPad },
        longitude: { gte: opts.lng - lngPad, lte: opts.lng + lngPad },
      },
      orderBy: { createdAt: "desc" },
      take: 80,
    }),
    yelpNear(opts.lat, opts.lng, opts.radiusMeters),
  ]);

  const yelpIds = new Set(
    opts.existing.map((place) => place.yelpId).filter((id): id is string => !!id),
  );
  const catalog = opts.existing.flatMap((place) => {
    const coord = coordOf(place);
    return coord
      ? [{ latitude: coord.lat, longitude: coord.lng, name: place.name }]
      : [];
  });

  const grouped = new Map<string, PlaceSeed>();

  for (const rec of recommendations) {
    if (!Number.isFinite(rec.latitude) || !Number.isFinite(rec.longitude)) continue;
    if (distanceMeters(opts.lat, opts.lng, rec.latitude, rec.longitude) > opts.radiusMeters) {
      continue;
    }
    const ethnicities = (rec.ethnicities ?? []).filter(Boolean).slice(0, 2);
    if (ethnicities.length === 0) continue;
    if (rec.yelpId && yelpIds.has(rec.yelpId)) continue;
    if (tooClose(rec.latitude, rec.longitude, rec.name, catalog)) continue;

    const key = rec.yelpId
      ? `yelp:${rec.yelpId}`
      : `${nameKey(rec.name)}:${rec.latitude.toFixed(3)}:${rec.longitude.toFixed(3)}`;
    const current = grouped.get(key);
    if (current) {
      current.recommendCount += 1;
      continue;
    }
    grouped.set(key, {
      id: rec.yelpId ? `yelp:${rec.yelpId}` : `rec:${rec.id}`,
      name: rec.name,
      address: rec.address,
      latitude: rec.latitude,
      longitude: rec.longitude,
      ethnicities,
      yelpId: rec.yelpId,
      category: "Restaurant",
      rating: null,
      priceLevel: null,
      imageUrl: null,
      yelpUrl: null,
      recommendCount: 1,
    });
  }

  const recommended = [...grouped.values()];

  for (const business of businesses) {
    const latitude = business.coordinates?.latitude;
    const longitude = business.coordinates?.longitude;
    if (
      latitude == null ||
      longitude == null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      continue;
    }
    if (distanceMeters(opts.lat, opts.lng, latitude, longitude) > opts.radiusMeters + 200) {
      continue;
    }
    const ethnicities = ethnicitiesFromYelp(business);
    if (ethnicities.length === 0) continue;
    if (yelpIds.has(business.id) || grouped.has(`yelp:${business.id}`)) continue;
    if (tooClose(latitude, longitude, business.name, catalog)) continue;
    if (tooClose(latitude, longitude, business.name, recommended)) continue;

    recommended.push({
      id: `yelp:${business.id}`,
      name: business.name,
      address: formatYelpAddress(business),
      latitude,
      longitude,
      ethnicities,
      yelpId: business.id,
      category: formatYelpCategory(business),
      rating: business.rating ?? null,
      priceLevel: business.price ?? null,
      imageUrl: business.image_url || null,
      yelpUrl: business.url || null,
      recommendCount: 0,
    });
  }

  return recommended
    .map((place): DiscoveredPlace => ({
      id: place.id,
      communityId: null,
      name: place.name,
      category: place.category,
      address: place.address,
      hours: null,
      location: {
        type: "Point",
        coordinates: [place.longitude, place.latitude],
      },
      yelpId: place.yelpId,
      rating: place.rating,
      priceLevel: place.priceLevel,
      imageUrl: place.imageUrl,
      yelpUrl: place.yelpUrl,
      ethnicities: place.ethnicities,
      distanceMeters: Math.round(
        distanceMeters(opts.lat, opts.lng, place.latitude, place.longitude),
      ),
      stored: false,
      ...(place.recommendCount > 0 ? { recommendCount: place.recommendCount } : {}),
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, DISCOVER_CAP);
}
