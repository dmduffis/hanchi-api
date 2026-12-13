import type { Request, Response, NextFunction } from "express";
import {
  getPoiWithGeometry,
  listPoisNear,
  mapPoi,
} from "../lib/geo";
import { discoverMapPlaces } from "../lib/mapDiscover";
import {
  placeRecommendSummary,
  recommendPlace,
  unrecommendPlace,
} from "../lib/placeRecommends";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";

export async function listPoisHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const nearRaw = typeof req.query.near === "string" ? req.query.near : "";
    const [latStr, lngStr] = nearRaw.split(",").map((s) => s.trim());
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({
        error: "near=lat,lng is required (e.g. near=40.72,-73.95)",
      });
      return;
    }

    const radiusRaw =
      typeof req.query.radius === "string" ? Number(req.query.radius) : 5000;
    const radiusMeters = Number.isFinite(radiusRaw)
      ? Math.min(Math.max(radiusRaw, 200), 50000)
      : 5000;

    const limitRaw =
      typeof req.query.limit === "string" ? Number(req.query.limit) : 80;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 80;

    const ethnicityRaw =
      typeof req.query.ethnicity === "string" ? req.query.ethnicity : "";
    const ethnicities = ethnicityRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const communityId =
      typeof req.query.communityId === "string" && req.query.communityId.trim()
        ? req.query.communityId.trim()
        : undefined;

    const unassignedOnly =
      req.query.unassignedOnly === "1" || req.query.unassignedOnly === "true";

    const rows = await listPoisNear({
      lat,
      lng,
      radiusMeters,
      ethnicities: ethnicities.length ? ethnicities : undefined,
      communityId,
      unassignedOnly,
      limit,
    });

    const pois = rows.map(mapPoi);
    // Map panning asks for ethnic restaurants in view, including ones that
    // are not stored and do not sit inside an enclave.
    const discover =
      !communityId &&
      (req.query.discover === "1" || req.query.discover === "true");
    if (discover) {
      const extra = await discoverMapPlaces({
        lat,
        lng,
        radiusMeters,
        existing: pois,
      }).catch((err: unknown) => {
        console.warn("map discover skipped", err);
        return [];
      });
      pois.push(...extra);
    }

    res.json({
      near: { lat, lng },
      radiusMeters,
      count: pois.length,
      pois,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPoiHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    const row = await getPoiWithGeometry(id);
    if (!row) {
      res.status(404).json({ error: "POI not found" });
      return;
    }

    const dishes = await prisma.dish.findMany({
      where: { poiId: id },
      orderBy: { name: "asc" },
    });

    const ethnicities = row.ethnicities ?? [];
    const viewerId = (req as AuthenticatedRequest).userId;

    res.json({
      ...mapPoi(row),
      recommends: await placeRecommendSummary(
        id,
        Array.isArray(ethnicities) ? ethnicities : [],
        viewerId,
      ),
      dishes: dishes.map((d) => ({
        id: d.id,
        poiId: d.poiId,
        name: d.name,
        description: d.description,
        priceRange: d.priceRange,
        imageUrl: d.imageUrl,
        communityId: row.communityId,
        ethnicities: Array.isArray(ethnicities) ? ethnicities.slice(0, 2) : [],
      })),
    });
  } catch (err) {
    next(err);
  }
}

export async function recommendPoiHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    const userId = (req as AuthenticatedRequest).userId;
    const result = await recommendPlace(id, userId);
    if ("status" in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function unrecommendPoiHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    const userId = (req as AuthenticatedRequest).userId;
    const result = await unrecommendPlace(id, userId);
    if ("status" in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
}
