import type { NextFunction, Request, Response } from "express";

import {
  ethnicitiesFromText,
  ethnicitiesFromYelp,
  knownEthnicities,
} from "../lib/ethnicities";
import { listPoisNear, mapPoi } from "../lib/geo";
import { prisma } from "../lib/prisma";
import { formatYelpAddress, searchYelpBusinesses } from "../lib/yelp";
import type { AuthenticatedRequest } from "../middleware/auth";

const LOOKUP_RADIUS_METERS = 600;
const LOOKUP_LIMIT = 8;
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

function rank(hit: PlaceHit, originLat: number, originLng: number, number: string | null): number {
  const dist = distanceMeters(originLat, originLng, hit.latitude, hit.longitude);
  const numberMatch =
    number != null && hit.address.toLowerCase().includes(number) ? 0 : 10000;
  return numberMatch + dist;
}

export async function lookupPlacesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: "lat and lng are required" });
      return;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: "lat and lng are out of range" });
      return;
    }

    const address =
      typeof req.query.address === "string" ? req.query.address.trim() : "";
    const number = streetNumber(address);
    const hits: PlaceHit[] = [];

    const rows = await listPoisNear({
      lat,
      lng,
      radiusMeters: LOOKUP_RADIUS_METERS,
      limit: 20,
    });

    for (const row of rows.map(mapPoi)) {
      const coords = row.location?.coordinates;
      if (!coords) continue;
      const [rowLng, rowLat] = coords;
      if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) continue;
      const ethnicities =
        row.ethnicities.length > 0
          ? knownEthnicities(row.ethnicities)
          : ethnicitiesFromText(`${row.name} ${row.category}`);
      hits.push({
        id: row.yelpId ? `yelp:${row.yelpId}` : `poi:${row.id}`,
        name: row.name,
        address: row.address?.trim() || address,
        latitude: rowLat,
        longitude: rowLng,
        ethnicities,
        category: row.category || null,
        poiId: row.id,
        yelpId: row.yelpId,
      });
    }

    try {
      const businesses = await searchYelpBusinesses({
        latitude: lat,
        longitude: lng,
        radiusMeters: LOOKUP_RADIUS_METERS,
        limit: 15,
      });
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
        if (
          distanceMeters(lat, lng, latitude, longitude) >
          LOOKUP_RADIUS_METERS + 200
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
        hits.push({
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
    } catch (err) {
      console.warn("recommendation lookup skipped Yelp", err);
    }

    const places = hits
      .filter((hit) => hit.name.trim() && hit.address.trim())
      .sort(
        (a, b) =>
          rank(a, lat, lng, number) - rank(b, lat, lng, number),
      )
      .slice(0, LOOKUP_LIMIT);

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
      res.status(400).json({ error: "Find the restaurant by address first." });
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
