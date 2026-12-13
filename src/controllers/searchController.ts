import type { Request, Response, NextFunction } from "express";
import {
  normalizeSearchScope,
  searchCatalog,
  type SearchScope,
} from "../lib/hybridSearch";

function textParam(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function listParam(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

function numberParam(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

export async function searchHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const q = textParam(req.query.q);
    if (!q) {
      res.status(400).json({ error: "Query param q is required" });
      return;
    }

    const lat = numberParam(req.query.lat);
    const lng = numberParam(req.query.lng);
    const hasPoint =
      lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    const state = textParam(req.query.state).toUpperCase();
    const { scope, radiusMeters } = normalizeSearchScope({
      scope: textParam(req.query.scope),
      lat: hasPoint ? lat : null,
      lng: hasPoint ? lng : null,
      state: state.length === 2 ? state : null,
      radiusMeters: numberParam(req.query.radius),
    });

    const results = await searchCatalog({
      q,
      scope,
      lat: hasPoint ? lat : null,
      lng: hasPoint ? lng : null,
      radiusMeters,
      state: state.length === 2 ? state : null,
      ethnicities: listParam(req.query.ethnicity),
      tags: listParam(req.query.tag),
    });

    res.json({
      query: q,
      scope: scope satisfies SearchScope,
      communities: results.area.communities,
      pois: results.area.pois,
      dishes: results.area.dishes,
      elsewhere: results.elsewhere,
    });
  } catch (err) {
    next(err);
  }
}
