/**
 * Another pass over Astoria and the Queens neighborhoods around it:
 * Ditmars, Steinway, Long Island City, Sunnyside, Woodside, and East Elmhurst.
 *
 * Distance-sorted pages walk outward from each corner, so small storefronts
 * are not buried under popular chains. Yelp stops at 240 results per search,
 * so the Astoria strips use overlapping circles instead of one wide radius.
 *
 * Usage: npx tsx scripts/fill-astoria-corridor.ts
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
  "scripts/data/astoria-corridor-progress.json",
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
  "greek",
  "mediterranean",
  "turkish",
  "lebanese",
  "brazilian",
  "latin",
  "mexican",
  "tacos",
  "italian",
  "pizza",
  "japanese",
  "korean",
  "thai",
  "chinese",
  "sushi",
  "coffee",
  "cafes",
  "bakeries",
].join(",");

const OUTSIDE_CITIES = new Set(
  ["brooklyn", "bronx", "manhattan", "flushing", "bayside", "college point", "whitestone"].map(
    (c) => c.toLowerCase(),
  ),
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
  // Steinway Street, north to south. Little Egypt sits in the middle of this strip.
  { name: "steinway-ditmars", lat: 40.7758, lng: -73.9098, radiusMeters: 900, maxOffset: 150, cuisine: true },
  { name: "steinway-30ave", lat: 40.7645, lng: -73.9125, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "steinway-broadway", lat: 40.7588, lng: -73.9185, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "steinway-36ave", lat: 40.7558, lng: -73.9212, radiusMeters: 800, maxOffset: 150, cuisine: true },
  // 31st Street, the other Astoria spine.
  { name: "31st-ditmars", lat: 40.7752, lng: -73.9132, radiusMeters: 900, maxOffset: 150, cuisine: true },
  { name: "31st-30ave", lat: 40.7666, lng: -73.9228, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "31st-broadway", lat: 40.7616, lng: -73.9258, radiusMeters: 850, maxOffset: 150, cuisine: true },
  { name: "astoria-blvd", lat: 40.7706, lng: -73.9188, radiusMeters: 900, maxOffset: 150 },
  { name: "astoria-park", lat: 40.7792, lng: -73.9258, radiusMeters: 1100, maxOffset: 150 },
  { name: "21st-broadway", lat: 40.7628, lng: -73.9332, radiusMeters: 900, maxOffset: 150 },
  { name: "ravenswood", lat: 40.7662, lng: -73.937, radiusMeters: 1000, maxOffset: 150 },
  { name: "dutch-kills", lat: 40.7538, lng: -73.9342, radiusMeters: 1000, maxOffset: 150 },
  { name: "lic-queens-plaza", lat: 40.7504, lng: -73.9374, radiusMeters: 1000, maxOffset: 150, cuisine: true },
  { name: "lic-court-sq", lat: 40.7472, lng: -73.9442, radiusMeters: 1100, maxOffset: 150, cuisine: true },
  { name: "lic-hunters", lat: 40.7428, lng: -73.9558, radiusMeters: 1100, maxOffset: 150 },
  { name: "sunnyside", lat: 40.7434, lng: -73.9196, radiusMeters: 1200, maxOffset: 150, cuisine: true },
  { name: "sunnyside-south", lat: 40.7372, lng: -73.9235, radiusMeters: 1000, maxOffset: 150 },
  { name: "woodside", lat: 40.7456, lng: -73.9029, radiusMeters: 1200, maxOffset: 150, cuisine: true },
  { name: "woodside-north", lat: 40.7548, lng: -73.9015, radiusMeters: 1000, maxOffset: 150 },
  { name: "astoria-heights", lat: 40.7812, lng: -73.9038, radiusMeters: 1300, maxOffset: 150 },
  { name: "east-elmhurst", lat: 40.7628, lng: -73.8735, radiusMeters: 1500, maxOffset: 150, cuisine: true },
  { name: "jackson-heights-west", lat: 40.7538, lng: -73.8888, radiusMeters: 1100, maxOffset: 150 },
];

const NAME_SEARCHES: { id: string; term: string; lat: number; lng: number; radiusMeters: number }[] = [
  { id: "name:egyptian", term: "egyptian", lat: 40.7645, lng: -73.9125, radiusMeters: 3500 },
  { id: "name:greek", term: "greek", lat: 40.7666, lng: -73.9228, radiusMeters: 4000 },
  { id: "name:albanian", term: "albanian", lat: 40.7645, lng: -73.9125, radiusMeters: 4000 },
  { id: "name:brazilian", term: "brazilian", lat: 40.7558, lng: -73.9212, radiusMeters: 3000 },
  { id: "name:lebanese", term: "lebanese", lat: 40.7645, lng: -73.9125, radiusMeters: 3000 },
  { id: "name:hookah", term: "hookah", lat: 40.7645, lng: -73.9125, radiusMeters: 2500 },
  { id: "name:moroccan", term: "moroccan", lat: 40.7616, lng: -73.9258, radiusMeters: 3000 },
  { id: "name:turkish", term: "turkish", lat: 40.7645, lng: -73.9125, radiusMeters: 3000 },
  { id: "name:czech", term: "czech", lat: 40.7666, lng: -73.9228, radiusMeters: 3000 },
  { id: "name:bosnian", term: "bosnian", lat: 40.7588, lng: -73.9185, radiusMeters: 3000 },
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

function inCorridor(business: YelpBusiness): boolean {
  const lat = business.coordinates?.latitude;
  const lng = business.coordinates?.longitude;
  if (lat == null || lng == null) return false;
  // East River to East Elmhurst, Astoria Heights south through Sunnyside.
  if (lat < 40.732 || lat > 40.792 || lng < -73.962 || lng > -73.855) return false;
  const state = business.location?.state?.toUpperCase();
  if (state && state !== "NY") return false;
  const city = (business.location?.city ?? "").trim().toLowerCase();
  if (OUTSIDE_CITIES.has(city)) return false;
  // Yelp calls Manhattan "New York". Queens zips start with 111, 113, or 114.
  // A longitude cutoff also catches the Upper East Side, which sits just across the river.
  if (city === "new york" || city === "nyc") {
    const zip = business.location?.zip_code ?? "";
    if (!/^(111|113|114|116)/.test(zip)) return false;
  }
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
  if (!inCorridor(business)) return "skipped";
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
        AND ST_Y(p2.location) BETWEEN 40.732 AND 40.792
        AND ST_X(p2.location) BETWEEN -73.962 AND -73.855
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
      COUNT(*) FILTER (WHERE address ILIKE '%Astoria%')::int AS astoria,
      COUNT(*) FILTER (WHERE address ILIKE '%Long Island City%')::int AS lic,
      COUNT(*) FILTER (WHERE address ILIKE '%Sunnyside%')::int AS sunnyside,
      COUNT(*) FILTER (WHERE address ILIKE '%Woodside%')::int AS woodside,
      COUNT(*) FILTER (WHERE address ILIKE '%Jackson Heights%')::int AS jackson_heights,
      COUNT(*) FILTER (WHERE address ILIKE '%East Elmhurst%')::int AS east_elmhurst,
      COUNT(*) FILTER (WHERE address ILIKE '%Elmhurst%' AND address NOT ILIKE '%East Elmhurst%')::int AS elmhurst,
      COUNT(*) FILTER (WHERE "communityId" = 'astoria-queens-new-york')::int AS little_egypt
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN 40.732 AND 40.792
      AND ST_X(p.location) BETWEEN -73.962 AND -73.855
    `,
  );
  console.log("\nAstoria corridor:", JSON.stringify(towns));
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
      const city = business.location?.city ?? "";
      const line = `${business.name} (${city})`;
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
  console.log("Scanning Astoria and the surrounding Queens neighborhoods…");
  await printCoverage();

  const progress = await loadProgress();
  const done = new Set(progress.completed);
  const seen = new Set<string>();
  let remaining: number | null = null;
  const reserve = 8;

  const guardQuota = () => {
    if (remaining != null && remaining <= reserve) {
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
        categories: "restaurants,food,cafes,mideastern,halal,greek,mediterranean",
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
    const assigned = await assignUnassignedInsideCommunities();
    console.log(`\nAssigned ${assigned} restaurants that sit inside an enclave.`);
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
