/**
 * Fill ethnic restaurants across Long Island (Nassau and Suffolk),
 * with extra depth around Bellport, Patchogue, and Westbury.
 *
 * Usage: npx tsx scripts/fill-long-island-restaurants.ts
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
  "scripts/data/long-island-fill-progress.json",
);

const CHAIN =
  /\b(chuck e\.? cheese|chipotle|taco bell|panda express|olive garden|applebee'?s|chili'?s|outback|buffalo wild wings|mcdonald'?s|wendy'?s|burger king|subway|domino'?s|pizza hut|papa john'?s|little caesars|kfc|popeyes|five guys|shake shack|starbucks|dunkin|panera|qdoba|moe'?s southwest|on the border|cheesecake factory|p\.?f\.? chang|benihana|red lobster|ihop|denny'?s|waffle house|cracker barrel|texas roadhouse|longhorn|carrabba|maggiano|buca di beppo|fazoli|sbarro|cici'?s|marco'?s pizza|jersey mike|firehouse subs|jimmy john|wingstop|raising cane|chick-fil-a|sonic|arby'?s|dairy queen|baskin|cold stone|krispy kreme|tgi friday|houlihan|uno pizz|friendly'?s|applebee|california pizza kitchen|bonefish|yard house|cheddar'?s|ruby tuesday|red robin|buffalo wild|papa gino|sbarro)\b/i;

const CORE_CATEGORIES =
  "chinese,italian,mexican,indpak,salvadoran,japanese,korean,greek,caribbean,thai,portuguese,latin,sushi,tacos";
const MORE_CATEGORIES =
  "vietnamese,persian,lebanese,halal,kosher,irish,brazilian,peruvian,colombian,cuban,dominican,haitian,filipino,pakistani,spanish,turkish,mediterranean,pizza,mideastern";

const NYC_CITIES = new Set(
  [
    "queens",
    "jamaica",
    "flushing",
    "bayside",
    "little neck",
    "douglaston",
    "glen oaks",
    "queens village",
    "cambria heights",
    "laurelton",
    "rosedale",
    "springfield gardens",
    "saint albans",
    "st. albans",
    "st albans",
    "hollis",
    "oakland gardens",
    "fresh meadows",
    "whitestone",
    "college point",
    "astoria",
    "long island city",
    "brooklyn",
    "bronx",
    "manhattan",
    "new york",
    "far rockaway",
    "broad channel",
    "howard beach",
    "ozone park",
    "woodhaven",
    "richmond hill",
    "kew gardens",
    "forest hills",
    "rego park",
    "elmhurst",
    "jackson heights",
    "corona",
    "east elmhurst",
    "ridgewood",
    "middle village",
    "maspeth",
    "woodside",
    "sunnyside",
    "bellerose",
    "floral park queens",
  ].map((c) => c.toLowerCase()),
);

const CT_CITIES = new Set(
  [
    "stamford",
    "bridgeport",
    "greenwich",
    "norwalk",
    "fairfield",
    "westport",
    "darien",
    "new canaan",
    "stratford",
    "milford",
    "west haven",
    "new haven",
    "larchmont",
    "mamaroneck",
    "rye",
    "port chester",
    "white plains",
  ].map((c) => c.toLowerCase()),
);

type SearchCenter = {
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  priority?: boolean;
  dense?: boolean;
};

const SEARCH_CENTERS: SearchCenter[] = [
  // Named first so thin towns get depth before the daily quota runs out.
  {
    name: "bellport",
    lat: 40.757,
    lng: -72.939,
    radiusMeters: 5500,
    priority: true,
    dense: true,
  },
  {
    name: "patchogue",
    lat: 40.7656,
    lng: -73.0152,
    radiusMeters: 6000,
    priority: true,
    dense: true,
  },
  {
    name: "westbury",
    lat: 40.7557,
    lng: -73.5876,
    radiusMeters: 5500,
    priority: true,
    dense: true,
  },
  {
    name: "hempstead",
    lat: 40.7062,
    lng: -73.6187,
    radiusMeters: 5500,
    priority: true,
    dense: true,
  },
  {
    name: "freeport",
    lat: 40.6576,
    lng: -73.5832,
    radiusMeters: 5500,
    priority: true,
    dense: true,
  },
  {
    name: "huntington",
    lat: 40.8682,
    lng: -73.4257,
    radiusMeters: 7000,
    priority: true,
    dense: true,
  },
  { name: "great-neck", lat: 40.8007, lng: -73.7285, radiusMeters: 6000, dense: true },
  { name: "port-washington", lat: 40.8257, lng: -73.6982, radiusMeters: 6000 },
  { name: "new-hyde-park", lat: 40.7351, lng: -73.6879, radiusMeters: 5500, dense: true },
  { name: "valley-stream", lat: 40.6643, lng: -73.7085, radiusMeters: 6500, dense: true },
  { name: "long-beach", lat: 40.5884, lng: -73.6579, radiusMeters: 6000 },
  { name: "rockville-centre", lat: 40.6587, lng: -73.6412, radiusMeters: 6000, dense: true },
  { name: "garden-city", lat: 40.7268, lng: -73.6343, radiusMeters: 5000, dense: true },
  { name: "mineola", lat: 40.7493, lng: -73.6407, radiusMeters: 5000, dense: true },
  { name: "hicksville", lat: 40.7684, lng: -73.5251, radiusMeters: 6500, dense: true },
  { name: "levittown", lat: 40.7259, lng: -73.5143, radiusMeters: 5500, dense: true },
  { name: "massapequa", lat: 40.6807, lng: -73.4743, radiusMeters: 7000, dense: true },
  { name: "farmingdale", lat: 40.7326, lng: -73.4454, radiusMeters: 6500, dense: true },
  { name: "glen-cove", lat: 40.8623, lng: -73.6337, radiusMeters: 6000 },
  { name: "syosset", lat: 40.8262, lng: -73.5021, radiusMeters: 7000 },
  { name: "commack", lat: 40.8429, lng: -73.2929, radiusMeters: 7500, dense: true },
  { name: "babylon", lat: 40.6957, lng: -73.3257, radiusMeters: 7000, dense: true },
  { name: "amityville", lat: 40.6789, lng: -73.4171, radiusMeters: 6000 },
  { name: "bay-shore", lat: 40.7251, lng: -73.2454, radiusMeters: 7000, dense: true },
  { name: "brentwood", lat: 40.7812, lng: -73.2462, radiusMeters: 7000, dense: true },
  { name: "hauppauge", lat: 40.8257, lng: -73.2026, radiusMeters: 6000 },
  { name: "sayville", lat: 40.7359, lng: -73.0821, radiusMeters: 5500 },
  { name: "holbrook", lat: 40.8123, lng: -73.0784, radiusMeters: 6500 },
  { name: "ronkonkoma", lat: 40.8351, lng: -73.1123, radiusMeters: 7000 },
  { name: "selden", lat: 40.8665, lng: -73.0357, radiusMeters: 7500 },
  { name: "port-jefferson", lat: 40.9465, lng: -73.0693, radiusMeters: 8000 },
  { name: "mount-sinai", lat: 40.947, lng: -72.996, radiusMeters: 7000 },
  { name: "shirley", lat: 40.8015, lng: -72.8676, radiusMeters: 7500 },
  { name: "moriches", lat: 40.8004, lng: -72.7898, radiusMeters: 8000 },
  { name: "riverhead", lat: 40.917, lng: -72.662, radiusMeters: 9000, priority: true },
  { name: "hampton-bays", lat: 40.869, lng: -72.5176, radiusMeters: 9000 },
  { name: "southampton", lat: 40.8843, lng: -72.3895, radiusMeters: 8000 },
  { name: "sag-harbor", lat: 40.9979, lng: -72.2926, radiusMeters: 7000 },
  { name: "east-hampton", lat: 40.9634, lng: -72.1848, radiusMeters: 8000 },
  { name: "montauk", lat: 41.0359, lng: -71.9545, radiusMeters: 8000 },
  { name: "greenport", lat: 41.1032, lng: -72.3593, radiusMeters: 12000 },
  { name: "mattituck", lat: 41.0012, lng: -72.5343, radiusMeters: 8000 },
  { name: "smithtown", lat: 40.8559, lng: -73.2007, radiusMeters: 7000 },
  { name: "lindenhurst", lat: 40.6868, lng: -73.3735, radiusMeters: 5500 },
  { name: "central-islip", lat: 40.7907, lng: -73.2018, radiusMeters: 5500, dense: true },
  { name: "east-meadow", lat: 40.7139, lng: -73.559, radiusMeters: 5000, dense: true },
  { name: "oceanside", lat: 40.6387, lng: -73.6401, radiusMeters: 5000 },
  { name: "plainview", lat: 40.7765, lng: -73.4673, radiusMeters: 5500 },
];

type Progress = {
  completed: string[];
  created: number;
  updated: number;
  skipped: number;
  calls: number;
};

function isChain(name: string): boolean {
  return CHAIN.test(name);
}

function isLongIsland(business: YelpBusiness): boolean {
  const lat = business.coordinates?.latitude;
  const lng = business.coordinates?.longitude;
  if (lat == null || lng == null) return false;
  if (lat < 40.54 || lat > 41.18 || lng < -73.765 || lng > -71.84) return false;

  const state = business.location?.state?.toUpperCase();
  if (state && state !== "NY") return false;

  const city = (business.location?.city ?? "").trim().toLowerCase();
  if (NYC_CITIES.has(city) || CT_CITIES.has(city)) return false;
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
  if (!existing) return false;
  if (existing.imageUrl) return false;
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
  if (!isLongIsland(business)) return "skipped";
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

async function assignUnassignedInsideCommunities(): Promise<number> {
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
      WHERE p2."communityId" IS NULL
        AND ST_Y(p2.location) BETWEEN 40.54 AND 41.18
        AND ST_X(p2.location) BETWEEN -73.77 AND -71.85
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
      COUNT(*) FILTER (WHERE address ILIKE '%Bellport%')::int AS bellport,
      COUNT(*) FILTER (WHERE address ILIKE '%Patchogue%')::int AS patchogue,
      COUNT(*) FILTER (WHERE address ILIKE '%Westbury%')::int AS westbury,
      COUNT(*) FILTER (WHERE address ILIKE '%Hempstead%')::int AS hempstead,
      COUNT(*) FILTER (WHERE address ILIKE '%Freeport%')::int AS freeport,
      COUNT(*) FILTER (WHERE address ILIKE '%Huntington%')::int AS huntington,
      COUNT(*) FILTER (WHERE address ILIKE '%Hicksville%')::int AS hicksville,
      COUNT(*) FILTER (WHERE address ILIKE '%Mineola%')::int AS mineola,
      COUNT(*) FILTER (WHERE address ILIKE '%Brentwood%')::int AS brentwood,
      COUNT(*) FILTER (WHERE address ILIKE '%Riverhead%')::int AS riverhead,
      COUNT(*) FILTER (WHERE address ILIKE '%Southampton%')::int AS southampton,
      COUNT(*) FILTER (WHERE address ILIKE '%Montauk%')::int AS montauk,
      COUNT(*) FILTER (WHERE address ILIKE '%Babylon%')::int AS babylon,
      COUNT(*) FILTER (WHERE address ILIKE '%Bay Shore%')::int AS bay_shore,
      COUNT(*) FILTER (WHERE address ILIKE '%Massapequa%')::int AS massapequa,
      COUNT(*) FILTER (WHERE address ILIKE '%Valley Stream%')::int AS valley_stream,
      COUNT(*) FILTER (WHERE address ILIKE '%Garden City%')::int AS garden_city
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN 40.54 AND 41.18
      AND ST_X(p.location) BETWEEN -73.765 AND -71.84
    `,
  );
  const island = await prisma.$queryRawUnsafe(
    `
    SELECT
      COUNT(*)::int AS n,
      COUNT(*) FILTER (WHERE "communityId" IS NOT NULL)::int AS in_enclave,
      COUNT(*) FILTER (WHERE "communityId" IS NULL)::int AS standalone,
      COUNT(*) FILTER (WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '')::int AS photos
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN 40.54 AND 41.18
      AND ST_X(p.location) BETWEEN -73.765 AND -71.84
    `,
  );
  console.log("\nLong Island coverage:");
  console.log("  island", JSON.stringify(island));
  console.log("  towns", JSON.stringify(towns));
}

async function runSearch(opts: {
  center: SearchCenter;
  categories: string;
  offset?: number;
}): Promise<{ businesses: YelpBusiness[]; remaining: number | null }> {
  const result = await searchYelpBusinessesDetailed({
    latitude: opts.center.lat,
    longitude: opts.center.lng,
    radiusMeters: opts.center.radiusMeters,
    limit: 50,
    offset: opts.offset || undefined,
    categories: opts.categories,
  });
  await new Promise((r) => setTimeout(r, 220));
  return { businesses: result.businesses, remaining: result.dailyRemaining };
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
  console.log("Filling restaurants across Long Island…");
  await printCoverage();

  const progress = await loadProgress();
  const done = new Set(progress.completed);
  const seen = new Set<string>();
  let remaining: number | null = null;
  const reserve = 4;

  const runJob = async (
    id: string,
    center: SearchCenter,
    categories: string,
    offset = 0,
  ): Promise<YelpBusiness[] | null> => {
    if (done.has(id)) return null;
    if (remaining != null && remaining <= reserve) {
      throw new YelpRateLimitError(
        `Stopping with ${remaining} Yelp calls left so a few remain for the app.`,
        remaining,
        null,
      );
    }
    const result = await runSearch({ center, categories, offset });
    remaining = result.remaining;
    progress.calls += 1;
    const stats = await ingest(result.businesses, seen, progress);
    done.add(id);
    progress.completed = [...done];
    await saveProgress(progress);
    console.log(
      `  ${id}: fetched=${result.businesses.length} created=${stats.created} updated=${stats.updated} skipped=${stats.skipped} remaining=${remaining ?? "?"}`,
    );
    return result.businesses;
  };

  try {
    for (const center of SEARCH_CENTERS) {
      const core0 = await runJob(
        `${center.name}:core:0`,
        center,
        CORE_CATEGORIES,
        0,
      );
      const more0 = await runJob(
        `${center.name}:more:0`,
        center,
        MORE_CATEGORIES,
        0,
      );

      const wantSecondPage = Boolean(center.priority || center.dense);
      if (wantSecondPage && (core0 == null || core0.length >= 50)) {
        const core50 = await runJob(
          `${center.name}:core:50`,
          center,
          CORE_CATEGORIES,
          50,
        );
        if (
          center.priority &&
          (core50 == null || core50.length >= 50)
        ) {
          await runJob(
            `${center.name}:core:100`,
            center,
            CORE_CATEGORIES,
            100,
          );
        }
      }
      if (
        (center.priority || center.dense) &&
        (more0 == null || more0.length >= 50)
      ) {
        await runJob(`${center.name}:more:50`, center, MORE_CATEGORIES, 50);
      }
    }

    const assigned = await assignUnassignedInsideCommunities();
    console.log(`\nAssigned ${assigned} restaurants that sit inside an enclave.`);
    await flushSearchEmbeddings();
  } catch (err) {
    if (err instanceof YelpRateLimitError) {
      console.error(
        `Yelp rate limit reached. remaining=${err.remaining} reset=${err.resetTime}`,
      );
      const assigned = await assignUnassignedInsideCommunities();
      console.log(`Saved progress: assigned=${assigned} calls=${progress.calls}`);
      await saveProgress(progress);
    } else {
      throw err;
    }
  }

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
