import type { NextFunction, Request, Response } from "express";

import {
  ethnicitiesFromText,
  ethnicitiesFromYelp,
  knownEthnicities,
} from "../lib/ethnicities";
import { listRecentRecommendations } from "../lib/placeRecommends";
import { getPoiWithGeometry, listPoisNear, mapPoi } from "../lib/geo";
import { prisma } from "../lib/prisma";
import { formatYelpAddress, searchYelpBusinesses } from "../lib/yelp";
import type { AuthenticatedRequest } from "../middleware/auth";

const LOOKUP_RADIUS_METERS = 600;
/** Yelp's max radius. A name search should still reach across a city. */
const NAME_RADIUS_METERS = 40000;
const LOOKUP_LIMIT = 8;
const NAME_LOOKUP_LIMIT = 20;
const DAILY_LIMIT = 20;

export type PlaceHit = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  ethnicities: string[];
  category: string | null;
  poiId: string | null;
  yelpId: string | null;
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
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function streetNumber(address: string): string | null {
  return address.match(/\d{1,6}/)?.[0] ?? null;
}

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function addressInRegion(address: string, region: string, place: string): boolean {
  if (!region && !place) return true;
  const text = ` ${address.toLowerCase()} `;
  if (place && text.includes(place.toLowerCase())) return true;
  if (!region) return false;
  const abbr = region.toLowerCase();
  return (
    text.includes(`, ${abbr} `) ||
    text.includes(`, ${abbr},`) ||
    text.includes(` ${abbr} `)
  );
}

function nameMatches(businessName: string, query: string): boolean {
  const folded = nameKey(businessName);
  const needle = nameKey(query);
  if (!needle) return true;
  if (folded.includes(needle) || needle.includes(folded)) return true;
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3)
    .some((word) => folded.includes(word));
}

function rank(
  hit: PlaceHit,
  origin: { lat: number; lng: number } | null,
  number: string | null,
  name: string,
): number {
  const dist = origin
    ? distanceMeters(origin.lat, origin.lng, hit.latitude, hit.longitude)
    : 0;
  const folded = hit.name.trim().toLowerCase();
  const query = name.trim().toLowerCase();
  let tier = 1;
  if (query) {
    if (folded === query) tier = 0;
    else if (folded.startsWith(query)) tier = 1;
    else if (folded.includes(query)) tier = 2;
    else tier = 3;
  } else if (number && hit.address.toLowerCase().includes(number)) {
    tier = 0;
  }
  return tier * 10_000_000 + dist;
}

function hitFromMappedPoi(
  row: ReturnType<typeof mapPoi>,
  fallbackAddress: string,
): PlaceHit | null {
  const coords = row.location?.coordinates;
  if (!coords) return null;
  const [rowLng, rowLat] = coords;
  if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) return null;
  const ethnicities =
    row.ethnicities.length > 0
      ? knownEthnicities(row.ethnicities)
      : ethnicitiesFromText(`${row.name} ${row.category}`);
  return {
    id: row.yelpId ? `yelp:${row.yelpId}` : `poi:${row.id}`,
    name: row.name,
    address: row.address?.trim() || fallbackAddress,
    latitude: rowLat,
    longitude: rowLng,
    ethnicities,
    category: row.category || null,
    poiId: row.id,
    yelpId: row.yelpId,
  };
}

const FEED_DEFAULT = 60;
const FEED_MAX = 100;

function feedLimit(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n)) return FEED_DEFAULT;
  return Math.min(FEED_MAX, Math.max(1, Math.floor(n)));
}

/** GET /recommendations/feed — recent recommendations from everyone. */
export async function listRecommendFeedHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const places = await listRecentRecommendations(feedLimit(req.query.limit), q);
    res.json(places);
  } catch (err) {
    next(err);
  }
}

export async function lookupPlacesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const hasPoint =
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180;
    const name = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const address =
      typeof req.query.address === "string" ? req.query.address.trim() : "";
    const locationName =
      typeof req.query.location === "string" ? req.query.location.trim() : "";
    const region =
      typeof req.query.region === "string" ? req.query.region.trim().toUpperCase() : "";
    const areaSearch = region.length === 2;
    if (name.length < 2 && !hasPoint) {
      res.status(400).json({
        error: "Search by a restaurant name or an address.",
      });
      return;
    }

    const number = streetNumber(address);
    const hits: PlaceHit[] = [];
    const seen = new Set<string>();
    const addHit = (hit: PlaceHit | null) => {
      if (!hit || !hit.name.trim() || !hit.address.trim()) return;
      const key = hit.yelpId ? `yelp:${hit.yelpId}` : hit.poiId ? `poi:${hit.poiId}` : hit.id;
      if (seen.has(key)) return;
      seen.add(key);
      hits.push(hit);
    };

    if (name.length >= 2) {
      const named = await prisma.poi.findMany({
        where: areaSearch
          ? {
              name: { contains: name, mode: "insensitive" },
              OR: [
                ...(locationName.length > 1
                  ? [{ address: { contains: locationName, mode: "insensitive" as const } }]
                  : []),
                { address: { contains: `, ${region}`, mode: "insensitive" as const } },
                { address: { contains: ` ${region} `, mode: "insensitive" as const } },
              ],
            }
          : { name: { contains: name, mode: "insensitive" } },
        take: areaSearch ? 40 : 20,
        orderBy: { name: "asc" },
      });
      for (const poi of named) {
        const row = await getPoiWithGeometry(poi.id);
        if (!row) continue;
        addHit(hitFromMappedPoi(mapPoi(row), address));
      }
    }

    if (hasPoint && name.length < 2) {
      const rows = await listPoisNear({
        lat,
        lng,
        radiusMeters: LOOKUP_RADIUS_METERS,
        limit: 20,
      });
      for (const row of rows.map(mapPoi)) {
        addHit(hitFromMappedPoi(row, address));
      }
    }

    const searchRadius =
      name.length >= 2 ? NAME_RADIUS_METERS : LOOKUP_RADIUS_METERS;

    try {
      const yelpArea = areaSearch && locationName.length > 1;
      if (yelpArea || hasPoint) {
        const businesses = yelpArea
          ? await searchYelpBusinesses({
              location: locationName,
              term: name.length >= 2 ? name : undefined,
              limit: 20,
            })
          : await searchYelpBusinesses({
              latitude: lat,
              longitude: lng,
              radiusMeters: searchRadius,
              term: name.length >= 2 ? name : undefined,
              limit: 15,
            });
        for (const business of businesses) {
          if (name.length >= 2 && !nameMatches(business.name, name)) continue;
          if (
            areaSearch &&
            !addressInRegion(
              formatYelpAddress(business) ?? "",
              region,
              locationName,
            )
          ) {
            continue;
          }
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
          if (
            !yelpArea &&
            hasPoint &&
            distanceMeters(lat, lng, latitude, longitude) > searchRadius + 200
          ) {
            continue;
          }
          const formatted = formatYelpAddress(business);
          const existing = hits.find(
            (hit) =>
              (business.id && hit.yelpId === business.id) ||
              (nameKey(hit.name) === nameKey(business.name) &&
                distanceMeters(hit.latitude, hit.longitude, latitude, longitude) <
                  200),
          );
          if (existing) {
            if (existing.ethnicities.length === 0) {
              existing.ethnicities = ethnicitiesFromYelp(business);
            }
            if (!existing.address && formatted) existing.address = formatted;
            if (!existing.yelpId) existing.yelpId = business.id;
            continue;
          }
          addHit({
            id: `yelp:${business.id}`,
            name: business.name,
            address: formatted || address,
            latitude,
            longitude,
            ethnicities: ethnicitiesFromYelp(business),
            category:
              business.categories?.map((c) => c.title).filter(Boolean).join(", ") ||
              null,
            poiId: null,
            yelpId: business.id,
          });
        }
      }
    } catch (err) {
      console.warn("recommendation lookup skipped Yelp", err);
    }

    const origin = hasPoint ? { lat, lng } : null;
    const places = hits
      .filter((hit) => hit.name.trim() && hit.address.trim())
      .sort((a, b) => rank(a, origin, number, name) - rank(b, origin, number, name))
      .slice(0, name.length >= 2 ? NAME_LOOKUP_LIMIT : LOOKUP_LIMIT);

    res.json({ places });
  } catch (err) {
    next(err);
  }
}

type CreateBody = {
  kind?: unknown;
  name?: unknown;
  address?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  ethnicities?: unknown;
  dishName?: unknown;
  poiId?: unknown;
  yelpId?: unknown;
};

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export async function createRecommendationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body as CreateBody;
    const kind = body.kind === "dish" ? "dish" : body.kind === "restaurant" ? "restaurant" : null;
    if (!kind) {
      res.status(400).json({ error: "Choose a restaurant or a dish." });
      return;
    }

    const name = cleanText(body.name, 120);
    const address = cleanText(body.address, 240);
    const latitude = typeof body.latitude === "number" ? body.latitude : Number(body.latitude);
    const longitude = typeof body.longitude === "number" ? body.longitude : Number(body.longitude);
    const ethnicities = knownEthnicities(body.ethnicities);
    const dishName = kind === "dish" ? cleanText(body.dishName, 80) : "";
    const poiId = cleanText(body.poiId, 80) || null;
    const yelpId = cleanText(body.yelpId, 80) || null;

    if (!name) {
      res.status(400).json({ error: "Add the restaurant name." });
      return;
    }
    if (address.length < 3) {
      res.status(400).json({ error: "Add the restaurant address." });
      return;
    }
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      res.status(400).json({ error: "Find the restaurant first." });
      return;
    }
    if (ethnicities.length === 0) {
      res.status(400).json({ error: "Choose the culture this restaurant belongs to." });
      return;
    }
    if (kind === "dish" && dishName.length < 2) {
      res.status(400).json({ error: "Name the dish." });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const sentToday = await prisma.recommendation.count({
      where: { userId, createdAt: { gte: since } },
    });
    if (sentToday >= DAILY_LIMIT) {
      res.status(429).json({
        error: "You've sent a lot of recommendations today. Try again tomorrow.",
      });
      return;
    }

    if (poiId) {
      const poi = await prisma.poi.findUnique({
        where: { id: poiId },
        select: { id: true },
      });
      if (!poi) {
        res.status(400).json({ error: "That restaurant is no longer available." });
        return;
      }
    }

    const duplicate = await prisma.recommendation.findFirst({
      where: {
        userId,
        status: "pending",
        kind,
        name: { equals: name, mode: "insensitive" },
        address: { equals: address, mode: "insensitive" },
        dishName: kind === "dish" ? { equals: dishName, mode: "insensitive" } : null,
      },
      select: { id: true },
    });
    if (duplicate) {
      res.json({ id: duplicate.id });
      return;
    }

    const created = await prisma.recommendation.create({
      data: {
        userId,
        kind,
        name,
        address,
        latitude,
        longitude,
        ethnicities,
        dishName: kind === "dish" ? dishName : null,
        poiId,
        yelpId,
      },
      select: { id: true },
    });
    res.status(201).json({ id: created.id });
  } catch (err) {
    next(err);
  }
}

/** GET /recommendations/:id — place details for a restaurant recommendation. */
export async function getRecommendationPlaceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Recommendation id is required." });
      return;
    }

    const submission = await prisma.recommendation.findUnique({
      where: { id },
      select: {
        id: true,
        kind: true,
        name: true,
        address: true,
        latitude: true,
        longitude: true,
        ethnicities: true,
        poiId: true,
        yelpId: true,
      },
    });
    if (submission?.kind === "restaurant") {
      res.json({
        id: submission.id,
        name: submission.name,
        poiId: submission.poiId,
        address: submission.address,
        latitude: submission.latitude,
        longitude: submission.longitude,
        ethnicities: submission.ethnicities ?? [],
        yelpId: submission.yelpId,
      });
      return;
    }

    const endorsement = await prisma.placeRecommend.findUnique({
      where: { id },
      select: {
        id: true,
        poi: {
          select: {
            id: true,
            name: true,
            address: true,
            ethnicities: true,
            yelpId: true,
          },
        },
      },
    });
    if (endorsement) {
      res.json({
        id: endorsement.id,
        name: endorsement.poi.name,
        poiId: endorsement.poi.id,
        address: endorsement.poi.address,
        latitude: null,
        longitude: null,
        ethnicities: endorsement.poi.ethnicities ?? [],
        yelpId: endorsement.poi.yelpId,
      });
      return;
    }

    res.status(404).json({ error: "That restaurant is no longer available." });
  } catch (err) {
    next(err);
  }
}

/** DELETE /recommendations/:id — withdraw a recommendation this person sent. */
export async function deleteRecommendationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    const userId = (req as AuthenticatedRequest).userId;
    const row = await prisma.recommendation.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!row) {
      res.status(404).json({ error: "That recommendation is already gone." });
      return;
    }
    await prisma.recommendation.delete({ where: { id: row.id } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
