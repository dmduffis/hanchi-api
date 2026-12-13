/**
 * Fill ethnic restaurants near Apex and across North Carolina, then attach
 * restaurant photos to enclaves that still have none.
 *
 * Usage: npx tsx scripts/fill-apex-nc-restaurants.ts
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import {
  getYelpBusinessDetails,
  searchYelpBusinesses,
  YelpRateLimitError,
  type YelpBusiness,
} from "../src/lib/yelp";
import {
  syncYelpForCommunity,
  upsertStandaloneYelpBusiness,
} from "../src/lib/yelpSync";
import { DEFAULT_COMMUNITY_SYNC_RADIUS_M } from "../src/lib/communityBounds";

const CHAIN =
  /\b(chipotle|taco bell|panda express|olive garden|applebee'?s|chili'?s|outback|buffalo wild wings|mcdonald'?s|wendy'?s|burger king|subway|domino'?s|pizza hut|papa john'?s|little caesars|kfc|popeyes|five guys|shake shack|starbucks|dunkin|panera|qdoba|moe'?s southwest|on the border|cheesecake factory|p\.?f\.? chang|benihana|red lobster|ihop|denny'?s|waffle house|cracker barrel|texas roadhouse|longhorn|carrabba|maggiano|buca di beppo|fazoli|sbarro|cici'?s|marco'?s pizza|jersey mike|firehouse subs|jimmy john|wingstop|raising cane|chick-fil-a|sonic|arby'?s|dairy queen|baskin|cold stone|krispy kreme)\b/i;

const APEX_TERMS = [
  "indian",
  "chinese",
  "mexican",
  "vietnamese",
  "korean",
  "japanese",
  "thai",
  "italian",
  "greek",
  "lebanese",
  "ethiopian",
  "pakistani",
  "filipino",
  "caribbean",
  "peruvian",
  "salvadoran",
  "mediterranean",
  "sushi",
  "pho",
  "tacos",
];

const NC_TERMS = [
  "indian",
  "chinese",
  "mexican",
  "vietnamese",
  "korean",
  "japanese",
  "thai",
  "italian",
  "greek",
  "ethiopian",
  "pakistani",
  "caribbean",
  "salvadoran",
];

type SearchCenter = {
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  terms: string[];
  offsets?: number[];
};

const SEARCH_CENTERS: SearchCenter[] = [
  {
    name: "apex",
    lat: 35.7327,
    lng: -78.8503,
    radiusMeters: 10000,
    terms: APEX_TERMS,
    offsets: [0, 50],
  },
  {
    name: "cary",
    lat: 35.7915,
    lng: -78.7811,
    radiusMeters: 8000,
    terms: APEX_TERMS,
    offsets: [0, 50],
  },
  {
    name: "holly-springs",
    lat: 35.6513,
    lng: -78.8336,
    radiusMeters: 8000,
    terms: NC_TERMS,
  },
  {
    name: "morrisville",
    lat: 35.8235,
    lng: -78.8253,
    radiusMeters: 7000,
    terms: ["indian", "chinese", "korean", "japanese", "vietnamese", "thai"],
    offsets: [0, 50],
  },
  {
    name: "raleigh",
    lat: 35.7796,
    lng: -78.6382,
    radiusMeters: 12000,
    terms: NC_TERMS,
    offsets: [0, 50],
  },
  {
    name: "durham",
    lat: 35.994,
    lng: -78.8986,
    radiusMeters: 10000,
    terms: NC_TERMS,
    offsets: [0, 50],
  },
  {
    name: "chapel-hill",
    lat: 35.9132,
    lng: -79.0558,
    radiusMeters: 8000,
    terms: NC_TERMS,
  },
  {
    name: "charlotte",
    lat: 35.2271,
    lng: -80.8431,
    radiusMeters: 14000,
    terms: NC_TERMS,
    offsets: [0, 50],
  },
  {
    name: "greensboro",
    lat: 36.0726,
    lng: -79.792,
    radiusMeters: 10000,
    terms: NC_TERMS,
  },
  {
    name: "winston-salem",
    lat: 36.0999,
    lng: -80.2442,
    radiusMeters: 9000,
    terms: NC_TERMS,
  },
  {
    name: "asheville",
    lat: 35.5951,
    lng: -82.5515,
    radiusMeters: 9000,
    terms: NC_TERMS,
  },
  {
    name: "wilmington",
    lat: 34.2257,
    lng: -77.9447,
    radiusMeters: 9000,
    terms: NC_TERMS,
  },
  {
    name: "fayetteville",
    lat: 35.0527,
    lng: -78.8784,
    radiusMeters: 9000,
    terms: NC_TERMS,
  },
  {
    name: "concord",
    lat: 35.4088,
    lng: -80.5795,
    radiusMeters: 8000,
    terms: NC_TERMS,
  },
  {
    name: "high-point",
    lat: 35.9557,
    lng: -80.0053,
    radiusMeters: 8000,
    terms: ["indian", "mexican", "chinese", "vietnamese", "italian"],
  },
  {
    name: "greenville-nc",
    lat: 35.6127,
    lng: -77.3664,
    radiusMeters: 8000,
    terms: ["indian", "mexican", "chinese", "vietnamese", "italian"],
  },
  {
    name: "hickory",
    lat: 35.7344,
    lng: -81.3445,
    radiusMeters: 9000,
    terms: ["hmong", "vietnamese", "southeast asian", "mexican", "chinese"],
  },
];

const NC_COMMUNITY_IDS = [
  "morrisville-north-carolina",
  "capital-blvd-raleigh",
  "durham-latino",
  "little-saigon-charlotte",
  "east-charlotte-latino",
  "university-city-charlotte",
  "marion-hickory-morganton-north-carolina",
];

const NC_EXTRA_TERMS: Record<string, string[]> = {
  "morrisville-north-carolina": [
    "indian",
    "indian restaurant",
    "south asian",
    "pakistani",
    "chinese",
    "korean",
    "japanese",
    "vietnamese",
  ],
  "capital-blvd-raleigh": [
    "mexican",
    "taqueria",
    "mexican restaurant",
    "salvadoran",
    "latin american",
  ],
  "durham-latino": [
    "mexican",
    "taqueria",
    "latin american",
    "salvadoran",
    "pupusas",
  ],
  "little-saigon-charlotte": [
    "vietnamese",
    "pho",
    "banh mi",
    "vietnamese restaurant",
    "chinese",
  ],
  "east-charlotte-latino": [
    "mexican",
    "salvadoran",
    "latin american",
    "pupusas",
    "taqueria",
  ],
  "university-city-charlotte": [
    "indian",
    "indian restaurant",
    "south asian",
    "pakistani",
  ],
  "marion-hickory-morganton-north-carolina": [
    "hmong",
    "southeast asian",
    "vietnamese",
    "thai",
    "chinese",
  ],
};

function isChain(name: string): boolean {
  return CHAIN.test(name);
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

async function upsertFetchedBusiness(
  business: YelpBusiness,
): Promise<"created" | "updated" | "photo" | "skipped"> {
  if (isChain(business.name)) return "skipped";
  const photoFilled = await refreshExistingPhoto(business);

  const existing = await prisma.poi.findUnique({
    where: { yelpId: business.id },
    select: { id: true, communityId: true, imageUrl: true },
  });

  if (existing?.communityId) {
    return photoFilled ? "photo" : "skipped";
  }

  const result = await upsertStandaloneYelpBusiness(business);
  if (result === "skipped") return photoFilled ? "photo" : "skipped";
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
      ORDER BY p2.id, ST_Distance(c.boundary::geography, p2.location::geography)
    ) nearest
    WHERE p.id = nearest.poi_id
    RETURNING p.id
    `,
  );
  return rows.length;
}

async function searchCenter(center: SearchCenter): Promise<{
  fetched: number;
  created: number;
  updated: number;
  photos: number;
  skipped: number;
  calls: number;
}> {
  const seen = new Set<string>();
  const businesses: YelpBusiness[] = [];
  let calls = 0;
  const offsets = center.offsets ?? [0];

  for (const term of center.terms) {
    for (const offset of offsets) {
      const batch = await searchYelpBusinesses({
        latitude: center.lat,
        longitude: center.lng,
        radiusMeters: center.radiusMeters,
        limit: 50,
        offset: offset || undefined,
        term,
      });
      calls += 1;
      for (const business of batch) {
        if (seen.has(business.id)) continue;
        seen.add(business.id);
        businesses.push(business);
      }
      if (batch.length < 50) break;
      await new Promise((r) => setTimeout(r, 220));
    }
    await new Promise((r) => setTimeout(r, 180));
  }

  let created = 0;
  let updated = 0;
  let photos = 0;
  let skipped = 0;
  for (const business of businesses) {
    const result = await upsertFetchedBusiness(business);
    if (result === "created") created += 1;
    else if (result === "updated") updated += 1;
    else if (result === "photo") photos += 1;
    else skipped += 1;
  }

  return {
    fetched: businesses.length,
    created,
    updated,
    photos,
    skipped,
    calls,
  };
}

async function resyncNorthCarolinaCommunities(): Promise<void> {
  console.log("\nRe-syncing North Carolina enclaves…");
  for (const id of NC_COMMUNITY_IDS) {
    const terms = NC_EXTRA_TERMS[id] ?? [];
    const before = await prisma.poi.count({ where: { communityId: id } });
    let fetched = 0;
    let upserted = 0;
    for (const term of terms) {
      const result = await syncYelpForCommunity(id, {
        radiusMeters: Math.max(DEFAULT_COMMUNITY_SYNC_RADIUS_M, 6000),
        limit: 50,
        term,
      });
      fetched += result.fetched;
      upserted += result.upserted;
      await new Promise((r) => setTimeout(r, 220));
    }
    const after = await prisma.poi.count({ where: { communityId: id } });
    console.log(
      `  ${id}: pois ${before}→${after} fetched=${fetched} upserted=${upserted}`,
    );
  }
}

async function backfillMissingPhotos(limit: number): Promise<number> {
  const missing = await prisma.$queryRawUnsafe<
    { id: string; yelpId: string; name: string }[]
  >(
    `
    SELECT p.id, p."yelpId", p.name
    FROM "Poi" p
    WHERE p."yelpId" IS NOT NULL
      AND (p."imageUrl" IS NULL OR p."imageUrl" = '')
    ORDER BY
      CASE
        WHEN p.location IS NOT NULL
         AND ST_Y(p.location) BETWEEN 33.7 AND 36.7
         AND ST_X(p.location) BETWEEN -84.4 AND -75.4
        THEN 0
        WHEN p."communityId" IS NOT NULL THEN 1
        ELSE 2
      END,
      p.name
    LIMIT $1
    `,
    limit,
  );

  console.log(`\nBackfilling photos for ${missing.length} restaurants…`);
  let filled = 0;
  for (const poi of missing) {
    try {
      const details = await getYelpBusinessDetails(poi.yelpId);
      const imageUrl = details?.image_url || details?.photos?.[0] || null;
      if (imageUrl) {
        await prisma.poi.update({
          where: { id: poi.id },
          data: { imageUrl },
        });
        filled += 1;
      }
    } catch (err) {
      if (err instanceof YelpRateLimitError) throw err;
      console.log(
        `  skip photo ${poi.name}: ${err instanceof Error ? err.message : err}`,
      );
    }
    await new Promise((r) => setTimeout(r, 180));
  }
  return filled;
}

async function setCommunityPhotosFromRestaurants(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `
    UPDATE "Community" c
    SET "imageUrl" = photo."imageUrl"
    FROM (
      SELECT DISTINCT ON (p."communityId")
        p."communityId",
        p."imageUrl"
      FROM "Poi" p
      WHERE p."communityId" IS NOT NULL
        AND p."imageUrl" IS NOT NULL
        AND p."imageUrl" <> ''
      ORDER BY p."communityId", p.rating DESC NULLS LAST, p.name ASC
    ) photo
    WHERE c.id = photo."communityId"
      AND (c."imageUrl" IS NULL OR c."imageUrl" = '')
    RETURNING c.id
    `,
  );
  return rows.length;
}

async function printCoverage() {
  const apex = await prisma.$queryRawUnsafe(
    `
    SELECT
      COUNT(*)::int AS n,
      COUNT(*) FILTER (WHERE address ILIKE '%Apex%')::int AS apex_addr,
      COUNT(*) FILTER (WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '')::int AS photos
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_DWithin(
        p.location::geography,
        ST_SetSRID(ST_MakePoint(-78.8503, 35.7327), 4326)::geography,
        15000
      )
    `,
  );
  const nc = await prisma.$queryRawUnsafe(
    `
    SELECT
      COUNT(*)::int AS n,
      COUNT(*) FILTER (WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '')::int AS photos,
      COUNT(*) FILTER (WHERE address ILIKE '%Apex%')::int AS apex_addr
    FROM "Poi" p
    WHERE p.location IS NOT NULL
      AND ST_Y(p.location) BETWEEN 33.7 AND 36.7
      AND ST_X(p.location) BETWEEN -84.4 AND -75.4
    `,
  );
  const photos = await prisma.$queryRawUnsafe(
    `
    SELECT
      (SELECT COUNT(*)::int FROM "Poi" WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '') AS pois_with_photo,
      (SELECT COUNT(*)::int FROM "Poi" WHERE "imageUrl" IS NULL OR "imageUrl" = '') AS pois_without_photo,
      (SELECT COUNT(*)::int FROM "Community" WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '') AS communities_with_photo
    `,
  );
  console.log("\nCoverage:");
  console.log("  Apex 15km", JSON.stringify(apex));
  console.log("  North Carolina", JSON.stringify(nc));
  console.log("  Photos", JSON.stringify(photos));
}

async function main() {
  console.log("Filling restaurants near Apex and across North Carolina…");
  await printCoverage();

  let calls = 0;
  try {
    for (const center of SEARCH_CENTERS) {
      const result = await searchCenter(center);
      calls += result.calls;
      console.log(
        `  ${center.name}: fetched=${result.fetched} created=${result.created} updated=${result.updated} photos=${result.photos} skipped=${result.skipped} calls=${result.calls}`,
      );
    }

    await resyncNorthCarolinaCommunities();

    const assigned = await assignUnassignedInsideCommunities();
    console.log(`\nAssigned ${assigned} restaurants that sit inside an enclave.`);

    const filledPhotos = await backfillMissingPhotos(180);
    console.log(`Filled ${filledPhotos} missing restaurant photos.`);

    const communityPhotos = await setCommunityPhotosFromRestaurants();
    console.log(`Set photos on ${communityPhotos} enclaves.`);
  } catch (err) {
    if (err instanceof YelpRateLimitError) {
      console.error(
        `Yelp rate limit reached after ~${calls} search calls. remaining=${err.remaining} reset=${err.resetTime}`,
      );
      const assigned = await assignUnassignedInsideCommunities();
      const communityPhotos = await setCommunityPhotosFromRestaurants();
      console.log(
        `Saved progress: assigned=${assigned} communityPhotos=${communityPhotos}`,
      );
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
