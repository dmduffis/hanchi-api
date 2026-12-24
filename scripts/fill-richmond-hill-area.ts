/**
 * Ethnic restaurants in Richmond Hill and the neighborhoods around it:
 * Liberty Avenue, Jamaica Avenue, Ozone Park, South Ozone Park, Woodhaven,
 * and the Kew Gardens edge.
 *
 * Distance-sorted pages walk outward from each strip, so small storefronts
 * are not buried under popular chains. Yelp stops at 240 results per search,
 * so the avenues use overlapping circles instead of one wide radius.
 *
 * Usage: npx tsx scripts/fill-richmond-hill-area.ts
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
  "scripts/data/richmond-hill-area-progress.json",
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
  "halal",
].join(",");

/** Ethnic categories, so a full generic page cannot crowd them out. */
const CUISINE_CATEGORIES = [
  "caribbean",
  "indpak",
  "pakistani",
  "halal",
  "chinese",
  "mexican",
  "latin",
  "italian",
  "pizza",
  "mideastern",
  "vegetarian",
  "bakeries",
  "coffee",
  "cafes",
].join(",");

const LAT_MIN = 40.665;
const LAT_MAX = 40.710;
const LNG_MIN = -73.862;
const LNG_MAX = -73.798;

const OUTSIDE_CITIES = new Set(
  ["brooklyn", "manhattan", "bronx", "staten island"].map((c) => c.toLowerCase()),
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
  // Liberty Avenue, Little Guyana, west to east.
  { name: "liberty-lecherts", lat: 40.6838, lng: -73.8478, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "liberty-111", lat: 40.6816, lng: -73.8364, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "liberty-van-wyck", lat: 40.6794, lng: -73.8248, radiusMeters: 800, maxOffset: 150, cuisine: true },
  // Jamaica Avenue through Richmond Hill and Woodhaven.
  { name: "jamaica-woodhaven", lat: 40.6936, lng: -73.8524, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "jamaica-richmond-hill", lat: 40.6994, lng: -73.8312, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "jamaica-121", lat: 40.7022, lng: -73.8188, radiusMeters: 800, maxOffset: 100, cuisine: true },
  // Atlantic Avenue and 101st Avenue.
  { name: "atlantic-richmond-hill", lat: 40.6892, lng: -73.8346, radiusMeters: 800, maxOffset: 150, cuisine: true },
  { name: "101ave-richmond-hill", lat: 40.6864, lng: -73.8288, radiusMeters: 800, maxOffset: 100, cuisine: true },
  // Ozone Park and South Ozone Park.
  { name: "ozone-park", lat: 40.6796, lng: -73.8442, radiusMeters: 1000, maxOffset: 150, cuisine: true },
  { name: "ozone-park-west", lat: 40.6768, lng: -73.8536, radiusMeters: 900, maxOffset: 100, cuisine: true },
  { name: "south-ozone-rockaway", lat: 40.6762, lng: -73.8214, radiusMeters: 1000, maxOffset: 150, cuisine: true },
  { name: "south-ozone-lefferts", lat: 40.6724, lng: -73.8218, radiusMeters: 900, maxOffset: 100 },
  { name: "kew-gardens", lat: 40.7082, lng: -73.8306, radiusMeters: 900, maxOffset: 100, cuisine: true },
];

const NAME_SEARCHES: { id: string; term: string; lat: number; lng: number; radiusMeters: number }[] = [
  { id: "name:guyanese", term: "guyanese", lat: 40.6816, lng: -73.8364, radiusMeters: 3000 },
  { id: "name:roti", term: "roti", lat: 40.6816, lng: -73.8364, radiusMeters: 2800 },
  { id: "name:trinidadian", term: "trinidadian", lat: 40.6816, lng: -73.8364, radiusMeters: 2800 },
  { id: "name:west-indian", term: "west indian", lat: 40.6816, lng: -73.8364, radiusMeters: 2800 },
  { id: "name:caribbean", term: "caribbean", lat: 40.6796, lng: -73.8442, radiusMeters: 2800 },
  { id: "name:indian", term: "indian", lat: 40.6816, lng: -73.8364, radiusMeters: 2800 },
  { id: "name:punjabi", term: "punjabi", lat: 40.6994, lng: -73.8312, radiusMeters: 2500 },
  { id: "name:bangladeshi", term: "bangladeshi", lat: 40.6994, lng: -73.8312, radiusMeters: 2500 },
  { id: "name:pakistani", term: "pakistani", lat: 40.6994, lng: -73.8312, radiusMeters: 2500 },
  { id: "name:halal", term: "halal", lat: 40.6816, lng: -73.8364, radiusMeters: 2500 },
  { id: "name:sikh", term: "sikh", lat: 40.6994, lng: -73.8312, radiusMeters: 2200 },
];

/** Assign only when the restaurant's culture matches that enclave. */
const ENCLAVE_ETHNICITIES: [string, string[]][] = [
  ["little-guyana-queens", ["guyanese", "trinidadian", "caribbean"]],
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
      ORDER BY p2.id, ST_Distance(c.boundary::geography, p2.location::geography)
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
      COUNT(*) FILTER (WHERE address ILIKE '%Richmond Hill%')::int AS richmond_hill,
      COUNT(*) FILTER (WHERE address ILIKE '%Ozone Park%')::int AS ozone_park,
      COUNT(*) FILTER (WHERE address ILIKE '%South Ozone%')::int AS south_ozone,
      COUNT(*) FILTER (WHERE address ILIKE '%Woodhaven%')::int AS woodhaven,
      COUNT(*) FILTER (WHERE address ILIKE '%Kew Gardens%')::int AS kew_gardens,
      COUNT(*) FILTER (WHERE "communityId" = 'little-guyana-queens')::int AS little_guyana,
      COUNT(*) FILTER (WHERE "communityId" IS NULL)::int AS unassigned,
      COUNT(*) FILTER (WHERE "imageUrl" IS NULL OR "imageUrl" = '')::int AS no_photo
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN ${LAT_MIN} AND ${LAT_MAX}
      AND ST_X(p.location) BETWEEN ${LNG_MIN} AND ${LNG_MAX}
    `,
  );
  console.log("\nRichmond Hill area:", JSON.stringify(towns));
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
  console.log("Scanning Richmond Hill and the neighborhoods around it…");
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
        categories: "restaurants,food,cafes,bakeries,caribbean,indpak,halal,pakistani",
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
