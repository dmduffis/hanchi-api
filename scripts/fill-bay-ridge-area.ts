/**
 * Ethnic restaurants in Bay Ridge and the blocks around it: 3rd, 4th, and
 * 5th Avenues, 86th Street, Dyker Heights, Fort Hamilton, and the south
 * edge of Sunset Park along the 5th Avenue Arab corridor.
 *
 * Distance-sorted pages walk outward from each strip, so small storefronts
 * are not buried under popular chains. Yelp stops at 240 results per search,
 * so the avenues use overlapping circles instead of one wide radius.
 *
 * Usage: npx tsx scripts/fill-bay-ridge-area.ts
 */
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import { ethnicitiesFromYelp } from "../src/lib/ethnicities";
import {
  searchYelpBusinessesDetailed,
  YelpRateLimitError,
  type YelpBusiness,
} from "../src/lib/yelp";
import { upsertStandaloneYelpBusiness } from "../src/lib/yelpSync";
import { indexPoiLexical, flushSearchEmbeddings } from "../src/lib/searchIndex";

const PROGRESS_PATH = path.join(
  process.cwd(),
  "scripts/data/bay-ridge-area-progress.json",
);

const CHAIN =
  /\b(chuck e\.? cheese|chipotle|taco bell|panda express|olive garden|applebee'?s|chili'?s|outback|buffalo wild wings|mcdonald'?s|wendy'?s|burger king|subway|domino'?s|pizza hut|papa john'?s|little caesars|kfc|popeyes|five guys|shake shack|starbucks|dunkin|panera|qdoba|moe'?s southwest|on the border|cheesecake factory|p\.?f\.? chang|benihana|red lobster|ihop|denny'?s|waffle house|cracker barrel|texas roadhouse|longhorn|carrabba|maggiano|buca di beppo|fazoli|sbarro|cici'?s|marco'?s pizza|jersey mike|firehouse subs|jimmy john|wingstop|raising cane|chick-fil-a|sonic|arby'?s|dairy queen|baskin|cold stone|krispy kreme|tgi friday|houlihan|uno pizz|friendly'?s|applebee|california pizza kitchen|bonefish|yard house|cheddar'?s|ruby tuesday|red robin|buffalo wild|papa gino|sbarro)\b/i;

const FOOD_CATEGORIES = [
  "restaurants",
  "food",
  "cafes",
  "coffee",
  "bakeries",
  "desserts",
  "delis",
  "sandwiches",
  "breakfast_brunch",
  "diners",
  "juicebars",
  "bubbletea",
  "gourmet",
  "mideastern",
  "halal",
].join(",");

/** Ethnic categories, so a full generic page cannot crowd them out. */
const CUISINE_CATEGORIES = [
  "mideastern",
  "halal",
  "lebanese",
  "turkish",
  "greek",
  "mediterranean",
  "italian",
  "pizza",
  "mexican",
  "latin",
  "chinese",
  "japanese",
  "korean",
  "thai",
  "indpak",
  "coffee",
  "cafes",
  "bakeries",
].join(",");

const LAT_MIN = 40.605;
const LAT_MAX = 40.652;
const LNG_MIN = -74.048;
const LNG_MAX = -73.988;

const OUTSIDE_CITIES = new Set(
  ["staten island", "manhattan", "queens", "bronx"].map((c) => c.toLowerCase()),
);

type SearchCenter = {
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  maxOffset: number;
  cuisine?: boolean;
};

const SEARCH_CENTERS: SearchCenter[] = [
  // 5th Avenue, the Little Palestine strip, north to south.
  { name: "fifth-68", lat: 40.6366, lng: -74.0164, radiusMeters: 700, maxOffset: 150, cuisine: true },
  { name: "fifth-75", lat: 40.6306, lng: -74.0214, radiusMeters: 700, maxOffset: 150, cuisine: true },
  { name: "fifth-80", lat: 40.6264, lng: -74.0246, radiusMeters: 700, maxOffset: 150, cuisine: true },
  { name: "fifth-86", lat: 40.6221, lng: -74.0281, radiusMeters: 700, maxOffset: 150, cuisine: true },
  { name: "fifth-93", lat: 40.6168, lng: -74.0322, radiusMeters: 700, maxOffset: 150, cuisine: true },
  // 3rd Avenue, Bay Ridge's other restaurant spine.
  { name: "third-72", lat: 40.6322, lng: -74.0254, radiusMeters: 750, maxOffset: 150, cuisine: true },
  { name: "third-80", lat: 40.6261, lng: -74.0296, radiusMeters: 750, maxOffset: 150, cuisine: true },
  { name: "third-86", lat: 40.6214, lng: -74.0326, radiusMeters: 750, maxOffset: 150, cuisine: true },
  { name: "third-94", lat: 40.6154, lng: -74.0356, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "fourth-86", lat: 40.6218, lng: -74.0302, radiusMeters: 700, maxOffset: 100, cuisine: true },
  { name: "bay-ridge-ave", lat: 40.6346, lng: -74.0232, radiusMeters: 800, maxOffset: 100, cuisine: true },
  { name: "86th-west", lat: 40.6208, lng: -74.0348, radiusMeters: 700, maxOffset: 100 },
  { name: "fort-hamilton", lat: 40.6114, lng: -74.0332, radiusMeters: 900, maxOffset: 100, cuisine: true },
  // Surrounding strips: Sunset Park south, Dyker Heights, and 13th Avenue.
  { name: "fifth-62", lat: 40.6412, lng: -74.0128, radiusMeters: 750, maxOffset: 150, cuisine: true },
  { name: "eighth-86", lat: 40.6212, lng: -74.0224, radiusMeters: 750, maxOffset: 100, cuisine: true },
  { name: "dyker-13-79", lat: 40.6264, lng: -74.0058, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "dyker-13-86", lat: 40.6206, lng: -74.0096, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "dyker-86-east", lat: 40.6194, lng: -74.0018, radiusMeters: 800, maxOffset: 100, cuisine: true },
  { name: "bath-beach-north", lat: 40.6078, lng: -74.0048, radiusMeters: 900, maxOffset: 100 },
];

const NAME_SEARCHES: { id: string; term: string; lat: number; lng: number; radiusMeters: number }[] = [
  { id: "name:palestinian", term: "palestinian", lat: 40.6264, lng: -74.0246, radiusMeters: 2500 },
  { id: "name:lebanese", term: "lebanese", lat: 40.6264, lng: -74.0246, radiusMeters: 2500 },
  { id: "name:yemeni", term: "yemeni", lat: 40.6306, lng: -74.0214, radiusMeters: 2500 },
  { id: "name:syrian", term: "syrian", lat: 40.6264, lng: -74.0246, radiusMeters: 2500 },
  { id: "name:egyptian", term: "egyptian", lat: 40.6322, lng: -74.0254, radiusMeters: 2500 },
  { id: "name:greek", term: "greek", lat: 40.6214, lng: -74.0326, radiusMeters: 2500 },
  { id: "name:turkish", term: "turkish", lat: 40.6264, lng: -74.0246, radiusMeters: 2500 },
  { id: "name:arab", term: "arab", lat: 40.6306, lng: -74.0214, radiusMeters: 2200 },
  { id: "name:knafeh", term: "knafeh", lat: 40.6306, lng: -74.0214, radiusMeters: 2200 },
  { id: "name:halal", term: "halal", lat: 40.6264, lng: -74.0246, radiusMeters: 2200 },
  { id: "name:middle-eastern", term: "middle eastern", lat: 40.6264, lng: -74.0246, radiusMeters: 2200 },
  { id: "name:hookah", term: "hookah", lat: 40.6264, lng: -74.0246, radiusMeters: 2000 },
  { id: "name:polish", term: "polish", lat: 40.6214, lng: -74.0326, radiusMeters: 2200 },
  { id: "name:italian-dyker", term: "italian", lat: 40.6206, lng: -74.0096, radiusMeters: 2200 },
  { id: "name:chinese-bay-ridge", term: "chinese", lat: 40.6264, lng: -74.0246, radiusMeters: 2200 },
];

/** Assign only when the restaurant's culture matches that enclave. */
const ENCLAVE_ETHNICITIES: [string, string[]][] = [
  ["little-palestine", ["palestinian", "lebanese", "yemeni", "syrian", "egyptian", "turkish"]],
  ["bay-ridge-brooklyn-new-york-city", ["palestinian"]],
];

type Progress = {
  completed: string[];
  created: number;
  updated: number;
  skipped: number;
  calls: number;
};

const createdNames: string[] = [];

function isChain(name: string): boolean {
  return CHAIN.test(name);
}

function inArea(business: YelpBusiness): boolean {
  const lat = business.coordinates?.latitude;
  const lng = business.coordinates?.longitude;
  if (lat == null || lng == null) return false;
  if (lat < LAT_MIN || lat > LAT_MAX || lng < LNG_MIN || lng > LNG_MAX) return false;
  const state = business.location?.state?.toUpperCase();
  if (state && state !== "NY") return false;
  const city = (business.location?.city ?? "").trim().toLowerCase();
  if (OUTSIDE_CITIES.has(city)) return false;
  return true;
}

async function loadProgress(): Promise<Progress> {
  try {
    const raw = await readFile(PROGRESS_PATH, "utf8");
    const parsed = JSON.parse(raw) as Progress;
    return {
      completed: parsed.completed ?? [],
      created: parsed.created ?? 0,
      updated: parsed.updated ?? 0,
      skipped: parsed.skipped ?? 0,
      calls: parsed.calls ?? 0,
    };
  } catch {
    return { completed: [], created: 0, updated: 0, skipped: 0, calls: 0 };
  }
}

async function saveProgress(progress: Progress): Promise<void> {
  await mkdir(path.dirname(PROGRESS_PATH), { recursive: true });
  await writeFile(PROGRESS_PATH, JSON.stringify(progress, null, 2));
}

async function refreshExistingPhoto(business: YelpBusiness): Promise<boolean> {
  if (!business.image_url) return false;
  const existing = await prisma.poi.findUnique({
    where: { yelpId: business.id },
    select: { id: true, imageUrl: true },
  });
  if (!existing || existing.imageUrl) return false;
  await prisma.poi.update({
    where: { id: existing.id },
    data: { imageUrl: business.image_url },
  });
  return true;
}

async function indexPoiByYelpId(yelpId: string): Promise<void> {
  const poi = await prisma.poi.findUnique({
    where: { yelpId },
    select: { id: true },
  });
  if (!poi) return;
  try {
    await indexPoiLexical(poi.id);
  } catch (err) {
    console.log(
      `  skip index ${yelpId}: ${err instanceof Error ? err.message : err}`,
    );
  }
}

async function upsertFetchedBusiness(
  business: YelpBusiness,
): Promise<"created" | "updated" | "photo" | "skipped"> {
  if (!inArea(business)) return "skipped";
  if (isChain(business.name)) return "skipped";
  if (ethnicitiesFromYelp(business).length === 0) return "skipped";

  const photoFilled = await refreshExistingPhoto(business);
  const existing = await prisma.poi.findUnique({
    where: { yelpId: business.id },
    select: { id: true, communityId: true },
  });

  if (existing?.communityId) {
    return photoFilled ? "photo" : "skipped";
  }

  const result = await upsertStandaloneYelpBusiness(business);
  if (result === "skipped") return photoFilled ? "photo" : "skipped";
  await indexPoiByYelpId(business.id);
  return existing ? "updated" : "created";
}

async function assignMatchingEnclaves(): Promise<number> {
  const values = ENCLAVE_ETHNICITIES.map(
    ([id, ethnicities]) =>
      `('${id}', ARRAY[${ethnicities.map((e) => `'${e}'`).join(",")}]::text[])`,
  ).join(",");
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `
    UPDATE "Poi" p
    SET "communityId" = nearest.id
    FROM (
      SELECT DISTINCT ON (p2.id)
        p2.id AS poi_id,
        c.id
      FROM "Poi" p2
      JOIN "Community" c
        ON c.boundary IS NOT NULL
       AND p2.location IS NOT NULL
       AND ST_Contains(c.boundary, p2.location::geometry)
      JOIN (VALUES ${values}) AS pref(id, ethnicities)
        ON pref.id = c.id
      WHERE p2."communityId" IS NULL
        AND p2.ethnicities && pref.ethnicities
        AND ST_Y(p2.location) BETWEEN ${LAT_MIN} AND ${LAT_MAX}
        AND ST_X(p2.location) BETWEEN ${LNG_MIN} AND ${LNG_MAX}
      ORDER BY p2.id,
        CASE WHEN c.id = 'little-palestine' THEN 0 ELSE 1 END,
        ST_Distance(c.boundary::geography, p2.location::geography)
    ) nearest
    WHERE p.id = nearest.poi_id
    RETURNING p.id
    `,
  );
  for (const row of rows) {
    try {
      await indexPoiLexical(row.id);
    } catch {
      // Search columns may lag a failed index; the restaurant is still stored.
    }
  }
  return rows.length;
}

async function printCoverage() {
  const towns = await prisma.$queryRawUnsafe(
    `
    SELECT
      COUNT(*)::int AS n,
      COUNT(*) FILTER (WHERE address ILIKE '%Bay Ridge%')::int AS bay_ridge,
      COUNT(*) FILTER (WHERE address ILIKE '%Dyker%')::int AS dyker,
      COUNT(*) FILTER (WHERE address ILIKE '%11209%')::int AS z11209,
      COUNT(*) FILTER (WHERE address ILIKE '%11228%')::int AS z11228,
      COUNT(*) FILTER (WHERE "communityId" = 'little-palestine')::int AS little_palestine,
      COUNT(*) FILTER (WHERE "communityId" = 'bay-ridge-brooklyn-new-york-city')::int AS bay_enclave,
      COUNT(*) FILTER (WHERE "communityId" IS NULL)::int AS unassigned,
      COUNT(*) FILTER (WHERE "imageUrl" IS NULL OR "imageUrl" = '')::int AS no_photo
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN ${LAT_MIN} AND ${LAT_MAX}
      AND ST_X(p.location) BETWEEN ${LNG_MIN} AND ${LNG_MAX}
    `,
  );
  console.log("\nBay Ridge:", JSON.stringify(towns));
}

async function ingest(
  businesses: YelpBusiness[],
  seen: Set<string>,
  progress: Progress,
): Promise<{ created: number; updated: number; skipped: number }> {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  for (const business of businesses) {
    if (seen.has(business.id)) continue;
    seen.add(business.id);
    const result = await upsertFetchedBusiness(business);
    if (result === "created") {
      created += 1;
      progress.created += 1;
      const line = `${business.name} (${business.location?.city ?? ""})`;
      createdNames.push(line);
      console.log(`    + ${line}`);
    } else if (result === "updated") {
      updated += 1;
      progress.updated += 1;
    } else {
      skipped += 1;
      progress.skipped += 1;
    }
  }
  return { created, updated, skipped };
}

async function main() {
  console.log("Scanning Bay Ridge and the neighborhoods around it…");
  await printCoverage();

  const progress = await loadProgress();
  const done = new Set(progress.completed);
  const seen = new Set<string>();
  let remaining: number | null = null;

  const guardQuota = () => {
    if (remaining != null && remaining >= 0 && remaining <= 8) {
      throw new YelpRateLimitError(
        `Stopping with ${remaining} Yelp calls left so a few remain for the app.`,
        remaining,
        null,
      );
    }
  };

  const runSearch = async (opts: {
    id: string;
    lat: number;
    lng: number;
    radiusMeters: number;
    categories?: string;
    term?: string;
    offset?: number;
  }): Promise<YelpBusiness[] | null> => {
    if (done.has(opts.id)) return null;
    guardQuota();
    const result = await searchYelpBusinessesDetailed({
      latitude: opts.lat,
      longitude: opts.lng,
      radiusMeters: opts.radiusMeters,
      limit: 50,
      offset: opts.offset || undefined,
      categories: opts.categories ?? FOOD_CATEGORIES,
      term: opts.term,
      sortBy: "distance",
    });
    await new Promise((r) => setTimeout(r, 250));
    remaining = result.dailyRemaining;
    progress.calls += 1;
    const stats = await ingest(result.businesses, seen, progress);
    done.add(opts.id);
    progress.completed = [...done];
    await saveProgress(progress);
    console.log(
      `  ${opts.id}: fetched=${result.businesses.length} created=${stats.created} updated=${stats.updated} skipped=${stats.skipped} remaining=${remaining ?? "?"}`,
    );
    return result.businesses;
  };

  const pageCenter = async (center: SearchCenter, categories: string, prefix: string) => {
    const doneId = `${center.name}:${prefix}:done`;
    if (done.has(doneId)) return;
    const maxOffset = Math.min(center.maxOffset, 150);
    for (let offset = 0; offset <= maxOffset; offset += 50) {
      const page = await runSearch({
        id: `${center.name}:${prefix}:${offset}`,
        lat: center.lat,
        lng: center.lng,
        radiusMeters: center.radiusMeters,
        categories,
        offset,
      });
      if (page != null && page.length < 50) {
        done.add(doneId);
        progress.completed = [...done];
        await saveProgress(progress);
        break;
      }
    }
  };

  try {
    for (const search of NAME_SEARCHES) {
      await runSearch({
        id: search.id,
        lat: search.lat,
        lng: search.lng,
        radiusMeters: search.radiusMeters,
        term: search.term,
        categories: "restaurants,food,cafes,bakeries,mideastern,halal,greek,mediterranean,lebanese,turkish",
      });
    }

    for (const center of SEARCH_CENTERS) {
      await pageCenter(center, FOOD_CATEGORIES, "food");
    }

    for (const center of SEARCH_CENTERS) {
      if (!center.cuisine) continue;
      await pageCenter(center, CUISINE_CATEGORIES, "cuisine");
    }
  } catch (err) {
    if (err instanceof YelpRateLimitError) {
      console.error(
        `Yelp rate limit reached. remaining=${err.remaining} reset=${err.resetTime}`,
      );
      await saveProgress(progress);
    } else {
      throw err;
    }
  }

  try {
    const assigned = await assignMatchingEnclaves();
    console.log(`\nAssigned ${assigned} restaurants that match an enclave.`);
    await flushSearchEmbeddings();
  } catch (err) {
    console.error(
      `Assignment or search index failed: ${err instanceof Error ? err.message : err}`,
    );
  }

  console.log(`\nCreated this run (${createdNames.length}):`);
  for (const name of createdNames) console.log(`  ${name}`);
  await printCoverage();
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
