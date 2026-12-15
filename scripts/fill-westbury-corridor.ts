/**
 * Thorough restaurant scan around Qahwah House in Westbury and the
 * surrounding Nassau towns: Old Westbury, Levittown, New Cassel,
 * Hicksville, Mineola, East Meadow, and the villages between them.
 *
 * Distance-sorted pages walk outward from each town center, so coffee
 * shops and small storefronts are not buried under popular chains.
 *
 * Usage: npx tsx scripts/fill-westbury-corridor.ts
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
  "scripts/data/westbury-corridor-progress.json",
);

const CHAIN =
  /\b(chuck e\.? cheese|chipotle|taco bell|panda express|olive garden|applebee'?s|chili'?s|outback|buffalo wild wings|mcdonald'?s|wendy'?s|burger king|subway|domino'?s|pizza hut|papa john'?s|little caesars|kfc|popeyes|five guys|shake shack|starbucks|dunkin|panera|qdoba|moe'?s southwest|on the border|cheesecake factory|p\.?f\.? chang|benihana|red lobster|ihop|denny'?s|waffle house|cracker barrel|texas roadhouse|longhorn|carrabba|maggiano|buca di beppo|fazoli|sbarro|cici'?s|marco'?s pizza|jersey mike|firehouse subs|jimmy john|wingstop|raising cane|chick-fil-a|sonic|arby'?s|dairy queen|baskin|cold stone|krispy kreme|tgi friday|houlihan|uno pizz|friendly'?s|applebee|california pizza kitchen|bonefish|yard house|cheddar'?s|ruby tuesday|red robin|buffalo wild|papa gino|sbarro)\b/i;

/** Wide net. Yelp ORs these aliases, then we keep places we can tag culturally. */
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
].join(",");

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

type SearchCenter = {
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  /** Keep paging while Yelp returns a full page, up to this offset. */
  maxOffset: number;
};

/**
 * Tight circles on the commercial strips, wider ones on residential villages.
 * Ordered so Qahwah House and the named towns run before the quota runs out.
 */
const SEARCH_CENTERS: SearchCenter[] = [
  // 541 Old Country Rd — Qahwah House, plus the Old Country storefronts beside it.
  { name: "qahwah-old-country", lat: 40.74732, lng: -73.59332, radiusMeters: 1600, maxOffset: 150 },
  // Downtown Westbury along Post Avenue.
  { name: "westbury-post", lat: 40.7559, lng: -73.5874, radiusMeters: 1500, maxOffset: 150 },
  // Northern Westbury toward Old Westbury and the Ellison Avenue restaurants.
  { name: "westbury-north", lat: 40.7685, lng: -73.5895, radiusMeters: 1800, maxOffset: 150 },
  { name: "old-westbury", lat: 40.7887, lng: -73.5993, radiusMeters: 3500, maxOffset: 150 },
  { name: "brookville", lat: 40.8134, lng: -73.5632, radiusMeters: 2800, maxOffset: 150 },
  { name: "east-norwich", lat: 40.8465, lng: -73.5326, radiusMeters: 2800, maxOffset: 150 },
  // Prospect Avenue — New Cassel addresses are often mailed as Westbury.
  { name: "new-cassel", lat: 40.7622, lng: -73.5645, radiusMeters: 1700, maxOffset: 150 },
  // Outer edges of that strip. Yelp stops at 240 results, so a second circle
  // picks up storefronts the first pass could not page to.
  { name: "new-cassel-south", lat: 40.7528, lng: -73.561, radiusMeters: 1200, maxOffset: 150 },
  { name: "new-cassel-north", lat: 40.7715, lng: -73.569, radiusMeters: 1200, maxOffset: 150 },
  { name: "salisbury", lat: 40.7454, lng: -73.5596, radiusMeters: 1600, maxOffset: 150 },
  { name: "carle-place", lat: 40.7526, lng: -73.6101, radiusMeters: 1800, maxOffset: 150 },
  { name: "mineola", lat: 40.7493, lng: -73.6407, radiusMeters: 2000, maxOffset: 150 },
  { name: "williston-park", lat: 40.7562, lng: -73.6445, radiusMeters: 1600, maxOffset: 100 },
  { name: "albertson", lat: 40.7723, lng: -73.6482, radiusMeters: 1800, maxOffset: 100 },
  { name: "roslyn", lat: 40.7998, lng: -73.6487, radiusMeters: 2500, maxOffset: 100 },
  { name: "garden-city", lat: 40.7268, lng: -73.6343, radiusMeters: 2200, maxOffset: 150 },
  { name: "uniondale", lat: 40.7004, lng: -73.5915, radiusMeters: 2500, maxOffset: 150 },
  { name: "east-meadow", lat: 40.714, lng: -73.559, radiusMeters: 2500, maxOffset: 150 },
  // Broadway / Old Country — Little India and the Hicksville strip.
  { name: "hicksville", lat: 40.7684, lng: -73.5251, radiusMeters: 2200, maxOffset: 150 },
  { name: "jericho", lat: 40.7926, lng: -73.5365, radiusMeters: 2500, maxOffset: 150 },
  { name: "levittown", lat: 40.7259, lng: -73.5143, radiusMeters: 2800, maxOffset: 150 },
  { name: "levittown-north", lat: 40.7445, lng: -73.518, radiusMeters: 1800, maxOffset: 150 },
  { name: "plainedge", lat: 40.7215, lng: -73.4855, radiusMeters: 2000, maxOffset: 100 },
  { name: "bethpage", lat: 40.7443, lng: -73.4821, radiusMeters: 2200, maxOffset: 150 },
  { name: "plainview", lat: 40.7765, lng: -73.4673, radiusMeters: 2400, maxOffset: 150 },
  { name: "wantagh", lat: 40.6834, lng: -73.5104, radiusMeters: 2500, maxOffset: 150 },
];

const NAME_SEARCHES: { id: string; term: string; lat: number; lng: number; radiusMeters: number }[] = [
  { id: "name:qahwah-house", term: "Qahwah House", lat: 40.74732, lng: -73.59332, radiusMeters: 3000 },
  { id: "name:qahwah", term: "qahwah", lat: 40.74732, lng: -73.59332, radiusMeters: 8000 },
  { id: "name:yemeni-westbury", term: "yemeni", lat: 40.74732, lng: -73.59332, radiusMeters: 8000 },
  { id: "name:yemeni-levittown", term: "yemeni", lat: 40.7259, lng: -73.5143, radiusMeters: 6000 },
  { id: "name:halal-westbury", term: "halal", lat: 40.7559, lng: -73.5874, radiusMeters: 5000 },
  { id: "name:halal-hicksville", term: "halal", lat: 40.7684, lng: -73.5251, radiusMeters: 4000 },
  { id: "name:kosher-westbury", term: "kosher", lat: 40.7685, lng: -73.5895, radiusMeters: 6000 },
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
  // Wantagh north through East Norwich, Garden City east through Plainview.
  if (lat < 40.66 || lat > 40.87 || lng < -73.68 || lng > -73.44) return false;
  const state = business.location?.state?.toUpperCase();
  if (state && state !== "NY") return false;
  const city = (business.location?.city ?? "").trim().toLowerCase();
  if (NYC_CITIES.has(city)) return false;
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
        AND ST_Y(p2.location) BETWEEN 40.66 AND 40.87
        AND ST_X(p2.location) BETWEEN -73.68 AND -73.44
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
      COUNT(*) FILTER (WHERE name ILIKE '%Qahwah%')::int AS qahwah,
      COUNT(*) FILTER (WHERE address ILIKE '%Westbury%' AND address NOT ILIKE '%Old Westbury%')::int AS westbury,
      COUNT(*) FILTER (WHERE address ILIKE '%Old Westbury%')::int AS old_westbury,
      COUNT(*) FILTER (WHERE address ILIKE '%Levittown%')::int AS levittown,
      COUNT(*) FILTER (WHERE address ILIKE '%Hicksville%')::int AS hicksville,
      COUNT(*) FILTER (WHERE address ILIKE '%Carle Place%')::int AS carle_place,
      COUNT(*) FILTER (WHERE address ILIKE '%Mineola%')::int AS mineola,
      COUNT(*) FILTER (WHERE address ILIKE '%East Meadow%')::int AS east_meadow,
      COUNT(*) FILTER (WHERE address ILIKE '%Uniondale%')::int AS uniondale,
      COUNT(*) FILTER (WHERE address ILIKE '%Jericho%')::int AS jericho,
      COUNT(*) FILTER (WHERE address ILIKE '%Garden City%')::int AS garden_city,
      COUNT(*) FILTER (WHERE address ILIKE '%Bethpage%')::int AS bethpage,
      COUNT(*) FILTER (WHERE address ILIKE '%Plainview%')::int AS plainview,
      COUNT(*) FILTER (WHERE address ILIKE '%Wantagh%')::int AS wantagh,
      COUNT(*) FILTER (WHERE address ILIKE '%Roslyn%')::int AS roslyn,
      COUNT(*) FILTER (WHERE address ILIKE '%Williston%')::int AS williston,
      COUNT(*) FILTER (WHERE address ILIKE '%Albertson%')::int AS albertson
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN 40.66 AND 40.87
      AND ST_X(p.location) BETWEEN -73.68 AND -73.44
    `,
  );
  console.log("\nCorridor coverage:", JSON.stringify(towns));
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
  console.log("Scanning Westbury, Old Westbury, Levittown, and nearby towns…");
  await printCoverage();

  const progress = await loadProgress();
  const done = new Set(progress.completed);
  const seen = new Set<string>();
  let remaining: number | null = null;
  const reserve = 12;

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

  try {
    for (const search of NAME_SEARCHES) {
      await runSearch({
        id: search.id,
        lat: search.lat,
        lng: search.lng,
        radiusMeters: search.radiusMeters,
        term: search.term,
        categories: "coffee,cafes,restaurants,food,bakeries,mideastern",
      });
    }

    for (const center of SEARCH_CENTERS) {
      if (done.has(`${center.name}:food:done`)) continue;
      // limit 50 + offset must stay <= 240.
      const maxOffset = Math.min(center.maxOffset, 150);
      for (let offset = 0; offset <= maxOffset; offset += 50) {
        const page = await runSearch({
          id: `${center.name}:food:${offset}`,
          lat: center.lat,
          lng: center.lng,
          radiusMeters: center.radiusMeters,
          offset,
        });
        // A short page is the edge of this circle. Null means the page already ran.
        if (page != null && page.length < 50) {
          done.add(`${center.name}:food:done`);
          progress.completed = [...done];
          await saveProgress(progress);
          break;
        }
      }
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
