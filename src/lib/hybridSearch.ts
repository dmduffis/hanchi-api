import { ethnicitiesForDishQuery } from "./dishCuisines";
import { embedQuery, vectorLiteral } from "./embeddings";
import { foodTagIdsMatchingQuery } from "./foodTags";
import { parseGeoJson } from "./geo";
import type { GeoJsonPoint } from "../types";
import { prisma } from "./prisma";

export type SearchScope = "near" | "state" | "us";

export type CatalogSearchInput = {
  q: string;
  scope: SearchScope;
  lat: number | null;
  lng: number | null;
  radiusMeters: number;
  state: string | null;
  ethnicities: string[];
  tags: string[];
};

type PoiHit = {
  id: string;
  communityId: string | null;
  name: string;
  category: string;
  address: string | null;
  hours: string | null;
  location: GeoJsonPoint | null;
  yelpId: string | null;
  rating: number | null;
  priceLevel: string | null;
  imageUrl: string | null;
  yelpUrl: string | null;
  ethnicities: string[];
  foodTags: string[];
  distanceMeters?: number;
  score?: number;
};

type CommunityHit = {
  id: string;
  name: string;
  neighborhood: string;
  city: string;
  description: string;
  heroEmoji: string | null;
  imageUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  poiCount: number;
  distanceMeters?: number;
  score?: number;
};

type DishHit = {
  id: string;
  poiId: string;
  name: string;
  description: string | null;
  priceRange: string | null;
  imageUrl: string | null;
  poiName: string;
  communityId: string | null;
  ethnicities: string[];
  distanceMeters?: number;
  score?: number;
};

export type CatalogSearchGroups = {
  communities: CommunityHit[];
  pois: PoiHit[];
  dishes: DishHit[];
};

const NEAR_DEFAULT_METERS = 40_234;
const IN_AREA_LIMIT = 20;
const ELSEWHERE_LIMIT = 8;

function num(value: number | string | null | undefined): number | null {
  if (value == null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function likePattern(q: string): string {
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  return `%${escaped}%`;
}

function tsText(q: string): string {
  return q.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
}

type SqlArgs = {
  q: string;
  ts: string;
  lat: number | null;
  lng: number | null;
  radius: number;
  scope: SearchScope;
  state: string | null;
  ethnicities: string[];
  tags: string[];
  queryTags: string[];
  queryCuisines: string[];
  like: string;
  embedding: string | null;
};

function argsOf(input: CatalogSearchInput, embedding: string | null): SqlArgs {
  return {
    q: input.q,
    ts: tsText(input.q) || input.q,
    lat: input.lat,
    lng: input.lng,
    radius: input.radiusMeters,
    scope: input.scope,
    state: input.state,
    ethnicities: input.ethnicities,
    tags: input.tags,
    queryTags: foodTagIdsMatchingQuery(input.q),
    queryCuisines: ethnicitiesForDishQuery(input.q),
    like: likePattern(input.q),
    embedding,
  };
}

/** Prisma's pg adapter cannot infer the type of an empty JS array. */
function pgTextArray(values: string[]): string {
  if (values.length === 0) return "{}";
  return `{${values
    .map((value) => `"${value.replace(/[\\"]/g, "\\$&")}"`)
    .join(",")}}`;
}

function params(a: SqlArgs): unknown[] {
  return [
    a.q,
    a.ts,
    a.lat,
    a.lng,
    a.radius,
    a.scope,
    a.state,
    pgTextArray(a.ethnicities),
    pgTextArray(a.tags),
    pgTextArray(a.queryTags),
    a.like,
    a.embedding,
    pgTextArray(a.queryCuisines),
  ];
}

const POI_IN_AREA = `
  (cardinality($9::text[]) = 0 OR p."foodTags" && $9::text[])
  AND (cardinality($8::text[]) = 0 OR p.ethnicities && $8::text[])
  AND (
    $6 = 'us'
    OR ($6 = 'state' AND p.state IS NOT NULL AND upper(p.state) = upper($7))
    OR (
      $6 = 'near'
      AND $3::float8 IS NOT NULL
      AND $4::float8 IS NOT NULL
      AND p.location IS NOT NULL
      AND ST_DWithin(
        p.location::geography,
        ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography,
        $5::float8
      )
    )
  )
`;

const POI_DISTANCE = `
  CASE
    WHEN $3::float8 IS NULL OR $4::float8 IS NULL OR p.location IS NULL THEN NULL
    ELSE ST_Distance(
      p.location::geography,
      ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography
    )
  END
`;

function poiFusion(withVector: boolean): string {
  const semantic = withVector
    ? `
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT p.id,
            row_number() OVER (ORDER BY p.embedding <#> $12::vector) AS rank_ix
          FROM "Poi" p
          WHERE $12::text IS NOT NULL
            AND p.embedding IS NOT NULL
            AND ${POI_IN_AREA}
          ORDER BY p.embedding <#> $12::vector
          LIMIT 40
        ) semantic_ranked
    `
    : "";

  return `
    WITH fused AS (
      SELECT id, sum(score)::float8 AS score
      FROM (
        SELECT id, 1.2 / (50 + rank_ix) AS score
        FROM (
          SELECT p.id,
            row_number() OVER (
              ORDER BY similarity(lower(p.name), lower($1)) DESC, p.name
            ) AS rank_ix
          FROM "Poi" p
          WHERE ${POI_IN_AREA}
            AND (
              p.name ILIKE $11 ESCAPE '\\'
              OR similarity(lower(p.name), lower($1)) > 0.34
              OR (cardinality($10::text[]) > 0 AND p."foodTags" && $10::text[])
            )
          ORDER BY similarity(lower(p.name), lower($1)) DESC, p.name
          LIMIT 40
        ) name_ranked
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT p.id,
            row_number() OVER (
              ORDER BY ts_rank_cd(p.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, p.name
            ) AS rank_ix
          FROM "Poi" p
          WHERE ${POI_IN_AREA}
            AND (
              (p.fts IS NOT NULL AND p.fts @@ plainto_tsquery('english', $2))
              OR coalesce(p."searchText", '') ILIKE $11 ESCAPE '\\'
              OR (cardinality($10::text[]) > 0 AND p."foodTags" && $10::text[])
            )
          ORDER BY ts_rank_cd(p.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, p.name
          LIMIT 40
        ) text_ranked
        UNION ALL
        SELECT id, 3.0 / (50 + rank_ix) AS score
        FROM (
          SELECT p.id,
            row_number() OVER (
              ORDER BY
                CASE
                  WHEN p.name ILIKE $11 ESCAPE '\\'
                    OR coalesce(p."searchText", '') ILIKE $11 ESCAPE '\\'
                  THEN 0 ELSE 1
                END,
                p.rating DESC NULLS LAST,
                p.name
            ) AS rank_ix
          FROM "Poi" p
          WHERE cardinality($13::text[]) > 0
            AND (
              p.ethnicities && $13::text[]
              OR p.name ILIKE $11 ESCAPE '\\'
              OR coalesce(p."searchText", '') ILIKE $11 ESCAPE '\\'
            )
            AND ${POI_IN_AREA}
          ORDER BY
            CASE
              WHEN p.name ILIKE $11 ESCAPE '\\'
                OR coalesce(p."searchText", '') ILIKE $11 ESCAPE '\\'
              THEN 0 ELSE 1
            END,
            p.rating DESC NULLS LAST,
            p.name
          LIMIT 40
        ) cuisine_ranked
        ${semantic}
      ) parts
      GROUP BY id
    )
    SELECT
      p.id,
      p."communityId",
      p.name,
      p.category,
      p.address,
      p.hours,
      ST_AsGeoJSON(p.location)::text AS location_geojson,
      p."yelpId",
      p.rating,
      p."priceLevel",
      p."imageUrl",
      p."yelpUrl",
      p.ethnicities,
      p."foodTags",
      ${POI_DISTANCE} AS distance_meters,
      fused.score
    FROM fused
    JOIN "Poi" p ON p.id = fused.id
    WHERE ($12::text IS NULL OR $12::text IS NOT NULL)
      AND cardinality($13::text[]) >= 0
    ORDER BY fused.score DESC, distance_meters ASC NULLS LAST, p.name ASC
    LIMIT ${IN_AREA_LIMIT}
  `;
}

function poiElsewhere(): string {
  return `
    SELECT
      p.id,
      p."communityId",
      p.name,
      p.category,
      p.address,
      p.hours,
      ST_AsGeoJSON(p.location)::text AS location_geojson,
      p."yelpId",
      p.rating,
      p."priceLevel",
      p."imageUrl",
      p."yelpUrl",
      p.ethnicities,
      p."foodTags",
      ${POI_DISTANCE} AS distance_meters,
      similarity(lower(p.name), lower($1))::float8 AS score
    FROM "Poi" p
    WHERE $6 <> 'us'
      AND (cardinality($9::text[]) = 0 OR p."foodTags" && $9::text[])
      AND (cardinality($8::text[]) = 0 OR p.ethnicities && $8::text[])
      AND NOT (${POI_IN_AREA})
      AND (
        lower(p.name) = lower($1)
        OR lower(p.name) LIKE lower($1) || '%'
        OR similarity(lower(p.name), lower($1)) >= 0.55
      )
      AND $2::text IS NOT NULL
      AND cardinality($10::text[]) >= 0
      AND $11::text IS NOT NULL
      AND ($12::text IS NULL OR $12::text IS NOT NULL)
      AND cardinality($13::text[]) >= 0
    ORDER BY score DESC, distance_meters ASC NULLS LAST
    LIMIT ${ELSEWHERE_LIMIT}
  `;
}

const COMMUNITY_IN_AREA = `
  (
    cardinality($8::text[]) = 0
    OR EXISTS (
      SELECT 1 FROM "Poi" ep
      WHERE ep."communityId" = c.id AND ep.ethnicities && $8::text[]
    )
  )
  AND (
    cardinality($9::text[]) = 0
    OR EXISTS (
      SELECT 1 FROM "Poi" tp
      WHERE tp."communityId" = c.id AND tp."foodTags" && $9::text[]
    )
  )
  AND (
    $6 = 'us'
    OR (
      $6 = 'state'
      AND EXISTS (
        SELECT 1 FROM "Poi" sp
        WHERE sp."communityId" = c.id AND upper(sp.state) = upper($7)
      )
    )
    OR (
      $6 = 'near'
      AND $3::float8 IS NOT NULL
      AND $4::float8 IS NOT NULL
      AND c.boundary IS NOT NULL
      AND ST_DWithin(
        c.boundary::geography,
        ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography,
        $5::float8
      )
    )
  )
`;

function communityFusion(withVector: boolean): string {
  const semantic = withVector
    ? `
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT c.id,
            row_number() OVER (ORDER BY c.embedding <#> $12::vector) AS rank_ix
          FROM "Community" c
          WHERE $12::text IS NOT NULL
            AND c.embedding IS NOT NULL
            AND ${COMMUNITY_IN_AREA}
          ORDER BY c.embedding <#> $12::vector
          LIMIT 40
        ) semantic_ranked
    `
    : "";
  return `
    WITH fused AS (
      SELECT id, sum(score)::float8 AS score
      FROM (
        SELECT id, 1.2 / (50 + rank_ix) AS score
        FROM (
          SELECT c.id,
            row_number() OVER (
              ORDER BY similarity(
                lower(regexp_replace(c.name, '\\s+in\\s+.+$', '', 'i')),
                lower($1)
              ) DESC, c.name
            ) AS rank_ix
          FROM "Community" c
          WHERE ${COMMUNITY_IN_AREA}
            AND (
              c.name ILIKE $11 ESCAPE '\\'
              OR similarity(lower(c.name), lower($1)) > 0.3
            )
          ORDER BY similarity(
            lower(regexp_replace(c.name, '\\s+in\\s+.+$', '', 'i')),
            lower($1)
          ) DESC, c.name
          LIMIT 40
        ) name_ranked
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT c.id,
            row_number() OVER (
              ORDER BY ts_rank_cd(c.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, c.name
            ) AS rank_ix
          FROM "Community" c
          WHERE ${COMMUNITY_IN_AREA}
            AND (
              (c.fts IS NOT NULL AND c.fts @@ plainto_tsquery('english', $2))
              OR coalesce(c."searchText", c.description, '') ILIKE $11 ESCAPE '\\'
            )
          ORDER BY ts_rank_cd(c.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, c.name
          LIMIT 40
        ) text_ranked
        UNION ALL
        SELECT id, 3.0 / (50 + rank_ix) AS score
        FROM (
          SELECT c.id,
            row_number() OVER (
              ORDER BY (
                SELECT count(*) FROM "Poi" ep
                WHERE ep."communityId" = c.id
                  AND ep.ethnicities && $13::text[]
              ) DESC, c.name
            ) AS rank_ix
          FROM "Community" c
          WHERE cardinality($13::text[]) > 0
            AND ${COMMUNITY_IN_AREA}
            AND EXISTS (
              SELECT 1 FROM "Poi" ep
              WHERE ep."communityId" = c.id
                AND ep.ethnicities && $13::text[]
            )
          ORDER BY (
            SELECT count(*) FROM "Poi" ep
            WHERE ep."communityId" = c.id
              AND ep.ethnicities && $13::text[]
          ) DESC, c.name
          LIMIT 40
        ) cuisine_ranked
        ${semantic}
      ) parts
      GROUP BY id
    )
    SELECT
      c.id,
      c.name,
      c.neighborhood,
      c.city,
      c.description,
      c."heroEmoji",
      c."imageUrl",
      ST_Y(ST_Centroid(c.boundary)) AS latitude,
      ST_X(ST_Centroid(c.boundary)) AS longitude,
      (SELECT COUNT(*)::int FROM "Poi" p WHERE p."communityId" = c.id) AS poi_count,
      CASE
        WHEN $3::float8 IS NULL OR c.boundary IS NULL THEN NULL
        ELSE ST_Distance(
          c.boundary::geography,
          ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography
        )
      END AS distance_meters,
      fused.score
    FROM fused
    JOIN "Community" c ON c.id = fused.id
    WHERE cardinality($10::text[]) >= 0
      AND ($12::text IS NULL OR $12::text IS NOT NULL)
      AND cardinality($13::text[]) >= 0
    ORDER BY fused.score DESC, distance_meters ASC NULLS LAST, c.name ASC
    LIMIT ${IN_AREA_LIMIT}
  `;
}

function communityElsewhere(): string {
  return `
    SELECT
      c.id,
      c.name,
      c.neighborhood,
      c.city,
      c.description,
      c."heroEmoji",
      c."imageUrl",
      ST_Y(ST_Centroid(c.boundary)) AS latitude,
      ST_X(ST_Centroid(c.boundary)) AS longitude,
      (SELECT COUNT(*)::int FROM "Poi" p WHERE p."communityId" = c.id) AS poi_count,
      CASE
        WHEN $3::float8 IS NULL OR c.boundary IS NULL THEN NULL
        ELSE ST_Distance(
          c.boundary::geography,
          ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography
        )
      END AS distance_meters,
      similarity(
        lower(regexp_replace(c.name, '\\s+in\\s+.+$', '', 'i')),
        lower($1)
      )::float8 AS score
    FROM "Community" c
    WHERE $6 <> 'us'
      AND NOT (${COMMUNITY_IN_AREA})
      AND (
        lower(regexp_replace(c.name, '\\s+in\\s+.+$', '', 'i')) = lower($1)
        OR lower(c.name) LIKE lower($1) || '%'
        OR similarity(lower(c.name), lower($1)) >= 0.55
      )
      AND $2::text IS NOT NULL
      AND cardinality($10::text[]) >= 0
      AND $11::text IS NOT NULL
      AND ($12::text IS NULL OR $12::text IS NOT NULL)
      AND cardinality($13::text[]) >= 0
    ORDER BY score DESC, distance_meters ASC NULLS LAST
    LIMIT ${ELSEWHERE_LIMIT}
  `;
}

function dishFusion(withVector: boolean): string {
  const semantic = withVector
    ? `
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT d.id,
            row_number() OVER (ORDER BY d.embedding <#> $12::vector) AS rank_ix
          FROM "Dish" d
          JOIN "Poi" p ON p.id = d."poiId"
          WHERE $12::text IS NOT NULL
            AND d.embedding IS NOT NULL
            AND ${POI_IN_AREA}
          ORDER BY d.embedding <#> $12::vector
          LIMIT 40
        ) semantic_ranked
    `
    : "";
  return `
    WITH fused AS (
      SELECT id, sum(score)::float8 AS score
      FROM (
        SELECT id, 1.2 / (50 + rank_ix) AS score
        FROM (
          SELECT d.id,
            row_number() OVER (
              ORDER BY similarity(lower(d.name), lower($1)) DESC, d.name
            ) AS rank_ix
          FROM "Dish" d
          JOIN "Poi" p ON p.id = d."poiId"
          WHERE ${POI_IN_AREA}
            AND (
              d.name ILIKE $11 ESCAPE '\\'
              OR similarity(lower(d.name), lower($1)) > 0.34
              OR (cardinality($10::text[]) > 0 AND p."foodTags" && $10::text[])
            )
          ORDER BY similarity(lower(d.name), lower($1)) DESC, d.name
          LIMIT 40
        ) name_ranked
        UNION ALL
        SELECT id, 1.0 / (50 + rank_ix) AS score
        FROM (
          SELECT d.id,
            row_number() OVER (
              ORDER BY ts_rank_cd(d.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, d.name
            ) AS rank_ix
          FROM "Dish" d
          JOIN "Poi" p ON p.id = d."poiId"
          WHERE ${POI_IN_AREA}
            AND (
              (d.fts IS NOT NULL AND d.fts @@ plainto_tsquery('english', $2))
              OR coalesce(d."searchText", d.name, '') ILIKE $11 ESCAPE '\\'
              OR coalesce(p."searchText", '') ILIKE $11 ESCAPE '\\'
            )
          ORDER BY ts_rank_cd(d.fts, plainto_tsquery('english', $2)) DESC NULLS LAST, d.name
          LIMIT 40
        ) text_ranked
        UNION ALL
        SELECT id, 2.4 / (50 + rank_ix) AS score
        FROM (
          SELECT d.id,
            row_number() OVER (
              ORDER BY similarity(lower(d.name), lower($1)) DESC, d.name
            ) AS rank_ix
          FROM "Dish" d
          JOIN "Poi" p ON p.id = d."poiId"
          WHERE cardinality($13::text[]) > 0
            AND (
              p.ethnicities && $13::text[]
              OR d.name ILIKE $11 ESCAPE '\\'
              OR coalesce(d."searchText", '') ILIKE $11 ESCAPE '\\'
            )
            AND ${POI_IN_AREA}
          ORDER BY similarity(lower(d.name), lower($1)) DESC, d.name
          LIMIT 40
        ) cuisine_ranked
        ${semantic}
      ) parts
      GROUP BY id
    )
    SELECT
      d.id,
      d."poiId",
      d.name,
      d.description,
      d."priceRange",
      d."imageUrl",
      p.name AS poi_name,
      p."communityId",
      p.ethnicities,
      ${POI_DISTANCE} AS distance_meters,
      fused.score
    FROM fused
    JOIN "Dish" d ON d.id = fused.id
    JOIN "Poi" p ON p.id = d."poiId"
    WHERE ($12::text IS NULL OR $12::text IS NOT NULL)
      AND cardinality($13::text[]) >= 0
    ORDER BY fused.score DESC, distance_meters ASC NULLS LAST, d.name ASC
    LIMIT ${IN_AREA_LIMIT}
  `;
}

type PoiRow = {
  id: string;
  communityId: string | null;
  name: string;
  category: string;
  address: string | null;
  hours: string | null;
  location_geojson: string | null;
  yelpId: string | null;
  rating: number | string | null;
  priceLevel: string | null;
  imageUrl: string | null;
  yelpUrl: string | null;
  ethnicities: string[] | null;
  foodTags: string[] | null;
  distance_meters: number | string | null;
  score: number | string | null;
};

type CommunityRow = {
  id: string;
  name: string;
  neighborhood: string;
  city: string;
  description: string;
  heroEmoji: string | null;
  imageUrl: string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  poi_count: number | string | null;
  distance_meters: number | string | null;
  score: number | string | null;
};

type DishRow = {
  id: string;
  poiId: string;
  name: string;
  description: string | null;
  priceRange: string | null;
  imageUrl: string | null;
  poi_name: string;
  communityId: string | null;
  ethnicities: string[] | null;
  distance_meters: number | string | null;
  score: number | string | null;
};

function mapPoi(row: PoiRow): PoiHit {
  const distance = num(row.distance_meters);
  const score = num(row.score);
  return {
    id: row.id,
    communityId: row.communityId,
    name: row.name,
    category: row.category,
    address: row.address,
    hours: row.hours,
    location: parseGeoJson<GeoJsonPoint>(row.location_geojson),
    yelpId: row.yelpId,
    rating: num(row.rating),
    priceLevel: row.priceLevel,
    imageUrl: row.imageUrl,
    yelpUrl: row.yelpUrl,
    ethnicities: Array.isArray(row.ethnicities) ? row.ethnicities.slice(0, 2) : [],
    foodTags: Array.isArray(row.foodTags) ? row.foodTags : [],
    ...(distance != null ? { distanceMeters: distance } : {}),
    ...(score != null ? { score } : {}),
  };
}

function mapCommunity(row: CommunityRow): CommunityHit {
  const distance = num(row.distance_meters);
  const score = num(row.score);
  return {
    id: row.id,
    name: row.name,
    neighborhood: row.neighborhood,
    city: row.city,
    description: row.description,
    heroEmoji: row.heroEmoji,
    imageUrl: row.imageUrl,
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    poiCount: num(row.poi_count) ?? 0,
    ...(distance != null ? { distanceMeters: distance } : {}),
    ...(score != null ? { score } : {}),
  };
}

function mapDish(row: DishRow): DishHit {
  const distance = num(row.distance_meters);
  const score = num(row.score);
  return {
    id: row.id,
    poiId: row.poiId,
    name: row.name,
    description: row.description,
    priceRange: row.priceRange,
    imageUrl: row.imageUrl,
    poiName: row.poi_name,
    communityId: row.communityId,
    ethnicities: Array.isArray(row.ethnicities) ? row.ethnicities.slice(0, 2) : [],
    ...(distance != null ? { distanceMeters: distance } : {}),
    ...(score != null ? { score } : {}),
  };
}

async function run<T>(sql: string, a: SqlArgs): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params(a));
}

export async function searchCatalog(input: CatalogSearchInput): Promise<{
  area: CatalogSearchGroups;
  elsewhere: CatalogSearchGroups;
}> {
  const vector = await embedQuery(input.q);
  const embedding = vector ? vectorLiteral(vector) : null;
  const a = argsOf(input, embedding);
  const withVector = embedding != null;
  const elsewhereOn = input.scope !== "us";

  const [pois, dishes, communities, elsePois, elseCommunities] = await Promise.all([
    run<PoiRow>(poiFusion(withVector), a),
    run<DishRow>(dishFusion(withVector), a),
    run<CommunityRow>(communityFusion(withVector), a),
    elsewhereOn ? run<PoiRow>(poiElsewhere(), a) : Promise.resolve([]),
    elsewhereOn ? run<CommunityRow>(communityElsewhere(), a) : Promise.resolve([]),
  ]);

  const empty: CatalogSearchGroups = { communities: [], pois: [], dishes: [] };
  return {
    area: {
      communities: communities.map(mapCommunity),
      pois: pois.map(mapPoi),
      dishes: dishes.map(mapDish),
    },
    elsewhere: elsewhereOn
      ? {
          communities: elseCommunities.map(mapCommunity),
          pois: elsePois.map(mapPoi),
          dishes: [],
        }
      : empty,
  };
}

export function normalizeSearchScope(raw: {
  scope: string;
  lat: number | null;
  lng: number | null;
  state: string | null;
  radiusMeters: number | null;
}): { scope: SearchScope; radiusMeters: number } {
  let scope: SearchScope =
    raw.scope === "state" || raw.scope === "us" || raw.scope === "near"
      ? raw.scope
      : raw.lat != null && raw.lng != null
        ? "near"
        : "us";
  if (scope === "near" && (raw.lat == null || raw.lng == null)) scope = "us";
  if (scope === "state" && !raw.state) scope = "us";
  const radius =
    raw.radiusMeters != null && Number.isFinite(raw.radiusMeters)
      ? Math.min(Math.max(raw.radiusMeters, 800), 200_000)
      : NEAR_DEFAULT_METERS;
  return { scope, radiusMeters: radius };
}

export type JournalSearchHit = { id: string; score: number };

/** Full-table moment search: note, person, place, inherited food tags, meaning. */
export async function searchJournalIds(
  q: string,
  limit: number,
): Promise<JournalSearchHit[]> {
  const vector = await embedQuery(q);
  const embedding = vector ? vectorLiteral(vector) : null;
  const tags = foodTagIdsMatchingQuery(q);
  const rows = await prisma.$queryRawUnsafe<{ id: string; score: number | string }[]>(
    `
    SELECT j.id,
      (
        coalesce(ts_rank_cd(j.fts, plainto_tsquery('english', $2)), 0)
        + CASE
            WHEN j.note ILIKE $3 ESCAPE '\\'
              OR u."displayName" ILIKE $3 ESCAPE '\\'
              OR c.name ILIKE $3 ESCAPE '\\'
              OR p.name ILIKE $3 ESCAPE '\\'
            THEN 0.6 ELSE 0
          END
        + CASE
            WHEN cardinality($4::text[]) > 0 AND p."foodTags" && $4::text[] THEN 0.45
            ELSE 0
          END
        + CASE
            WHEN $5::text IS NOT NULL AND j.embedding IS NOT NULL
            THEN greatest(0, -(j.embedding <#> $5::vector)) * 0.35
            ELSE 0
          END
      )::float8 AS score
    FROM "JournalEntry" j
    LEFT JOIN "User" u ON u.id = j."userId"
    LEFT JOIN "Community" c ON c.id = j."communityId"
    LEFT JOIN "Poi" p ON p.id = j."poiId"
    WHERE $1::text IS NOT NULL
      AND (
      (j.fts IS NOT NULL AND j.fts @@ plainto_tsquery('english', $2))
      OR j.note ILIKE $3 ESCAPE '\\'
      OR u."displayName" ILIKE $3 ESCAPE '\\'
      OR c.name ILIKE $3 ESCAPE '\\'
      OR coalesce(c.city, '') ILIKE $3 ESCAPE '\\'
      OR p.name ILIKE $3 ESCAPE '\\'
      OR coalesce(p."searchText", '') ILIKE $3 ESCAPE '\\'
      OR word_similarity(lower($1), lower(j.note)) > 0.45
      OR word_similarity(lower($1), lower(coalesce(u."displayName", ''))) > 0.45
      OR word_similarity(lower($1), lower(coalesce(p.name, ''))) > 0.45
      OR word_similarity(lower($1), lower(coalesce(c.name, ''))) > 0.45
      OR (cardinality($4::text[]) > 0 AND p."foodTags" && $4::text[])
      OR (
        $5::text IS NOT NULL
        AND j.embedding IS NOT NULL
        AND (j.embedding <#> $5::vector) < -0.25
      )
      )
    ORDER BY score DESC, j."createdAt" DESC
    LIMIT $6
    `,
    q,
    tsText(q) || q,
    likePattern(q),
    pgTextArray(tags),
    embedding,
    limit,
  );
  return rows.map((row) => ({ id: row.id, score: num(row.score) ?? 0 }));
}
