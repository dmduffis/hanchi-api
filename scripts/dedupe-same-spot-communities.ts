/**
 * Collapse enclave markers that sit on the same pin.
 *
 * - Merges duplicate rows for the same place (wiki city copies, same-name twins)
 * - Moves distinct neighborhoods off shared city-center pins
 *
 * Usage:
 *   npx tsx scripts/dedupe-same-spot-communities.ts           # dry-run
 *   npx tsx scripts/dedupe-same-spot-communities.ts --apply   # write
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false },
  }),
});

/** loser → winner. Same place, stacked or nearly stacked markers. */
const MERGES: Record<string, string> = {
  "dfw-china-town-richardson-texas": "richardson-chinatown",
  "little-asia-plano-texas": "little-asia-plano",
  "plano-texas": "plano-indian",
  "frisco-texas": "frisco-indian",
  "artesia-california":
    "little-india-artesia-california-pioneer-boulevard-between-183rd-st-and-south-st-",
  "dearborn-michigan": "little-arabia-dearborn",
  "kent-washington": "kent-seattle",
  "redmond-washington": "redmond-seattle",
  "irving-texas": "irving-pakistani",
  "sugar-land-texas": "sugar-land-houston",
  "katy-texas": "katy-houston",
  "watertown-massachusetts": "watertown-boston",
  "argyle-chicago-illinois": "argyle-chicago",
  "chinatown-malden-massachusetts": "chinatown-malden",
  "little-ethiopia-silver-spring-maryland": "little-ethiopia-silver-spring",
  "chinatown-boston-massachusetts": "chinatown-boston",
  "chinatown-houston-texas": "chinatown-houston",
  "chinatown-quincy-massachusetts": "chinatown-quincy",
  "chinatown-chicago-illinois": "chinatown-chicago",
  "little-lagos-houston-texas": "little-lagos-houston",
  "chinatown-allston-boston-massachusetts": "chinatown-boston",
  "little-bangladesh-jamaica-queens-new-york-city-new-york": "little-bangladesh",
};

/** Distinct neighborhoods that were geocoded onto a shared city pin. */
const MOVES: { id: string; lat: number; lng: number; note: string }[] = [
  {
    id: "little-pakistan-in-flatbush-brooklyn-new-york-city",
    lat: 40.6362,
    lng: -73.9664,
    note: "Coney Island Avenue, Midwood / Flatbush",
  },
  {
    id: "little-sri-lanka-tompkinsville-staten-island-new-york-city",
    lat: 40.6365,
    lng: -74.0854,
    note: "Tompkinsville, Staten Island",
  },
  {
    id: "little-yemen-the-bronx-new-york-city",
    lat: 40.8475,
    lng: -73.8669,
    note: "White Plains Road, Van Nest",
  },
  {
    id: "little-bangladesh-kensington-brooklyn-new-york-city-new-york",
    lat: 40.6462,
    lng: -73.9707,
    note: "Kensington, Brooklyn",
  },
  {
    id: "little-cambodia-the-bronx-new-york-city-new-york",
    lat: 40.8593,
    lng: -73.8985,
    note: "Fordham, Bronx",
  },
  {
    id: "greektown-toronto",
    lat: 43.6779,
    lng: -79.3489,
    note: "Danforth, Toronto",
  },
  {
    id: "little-portugal-toronto",
    lat: 43.6501,
    lng: -79.4336,
    note: "Dundas West, Toronto",
  },
  {
    id: "etobicoke-toronto-ontario",
    lat: 43.6436,
    lng: -79.5656,
    note: "Etobicoke, Toronto",
  },
  {
    id: "scarborough-toronto",
    lat: 43.773,
    lng: -79.2576,
    note: "Scarborough, Toronto",
  },
  {
    id: "little-kabul-chicago-illinois",
    lat: 41.9978,
    lng: -87.6872,
    note: "Devon Avenue, West Ridge",
  },
  {
    id: "polish-downtown-chicago-illinois",
    lat: 41.9036,
    lng: -87.6672,
    note: "Polish Triangle, Chicago",
  },
  {
    id: "south-boston-boston-massachusetts",
    lat: 42.3334,
    lng: -71.0495,
    note: "South Boston",
  },
  {
    id: "meadowview-sacramento-california",
    lat: 38.4832,
    lng: -121.4671,
    note: "Meadowview, Sacramento",
  },
  {
    id: "northgate-and-gardenland-sacramento-california",
    lat: 38.6202,
    lng: -121.4774,
    note: "Northgate / Gardenland, Sacramento",
  },
  {
    id: "little-kabul-fremont-california",
    lat: 37.5575,
    lng: -122.0062,
    note: "Fremont Boulevard, Centerville",
  },
  {
    id: "little-saigon-oklahoma-city-oklahoma",
    lat: 35.5005,
    lng: -97.5366,
    note: "Asian District, Oklahoma City",
  },
  {
    id: "via-italia-san-pedro-california",
    lat: 33.7269,
    lng: -118.2947,
    note: "South Cabrillo Avenue, San Pedro",
  },
  {
    id: "old-world-village-huntington-beach-california",
    lat: 33.7346,
    lng: -117.997,
    note: "Old World Village, Huntington Beach",
  },
  {
    id: "san-jose-california",
    lat: 37.3311,
    lng: -121.856,
    note: "Little Saigon, Story Road, San Jose",
  },
  {
    id: "san-jose-california-campbell-california",
    lat: 37.2871,
    lng: -121.9449,
    note: "Campbell, California",
  },
  {
    id: "lower-east-side-manhattan-new-york-city",
    lat: 40.715,
    lng: -73.9843,
    note: "Lower East Side, Manhattan",
  },
  {
    id: "capital-hill-oklahoma-city",
    lat: 35.4249,
    lng: -97.5128,
    note: "Capitol Hill, Oklahoma City",
  },
  {
    id: "fresno-california",
    lat: 36.7374,
    lng: -119.731,
    note: "Kings Canyon Road, southeast Fresno",
  },
  {
    id: "watertown-massachusetts-suburb-of-boston",
    lat: 42.366,
    lng: -71.2084,
    note: "Pleasant Street, Watertown",
  },
  {
    id: "little-india",
    lat: 40.7528,
    lng: -73.8924,
    note: "74th Street, Jackson Heights",
  },
  {
    id: "chinatown-west-montreal-quebec",
    lat: 45.4928,
    lng: -73.5804,
    note: "Shaughnessy Village, Montreal",
  },
];

async function mergeInto(loserId: string, winnerId: string) {
  const [winner, loser] = await Promise.all([
    prisma.community.findUnique({ where: { id: winnerId } }),
    prisma.community.findUnique({ where: { id: loserId } }),
  ]);
  if (!loser) {
    console.log(`  skip ${loserId} → ${winnerId} (loser missing)`);
    return;
  }
  if (!winner) {
    console.log(`  skip ${loserId} → ${winnerId} (winner missing)`);
    return;
  }

  const loserPois = await prisma.poi.count({ where: { communityId: loserId } });
  const winnerPois = await prisma.poi.count({
    where: { communityId: winnerId },
  });
  console.log(
    `  ${loserId} (${loserPois} pois) → ${winnerId} (${winnerPois} pois)`,
  );
  if (!apply) return;

  const pois = await prisma.poi.updateMany({
    where: { communityId: loserId },
    data: { communityId: winnerId },
  });

  const winnerStampUsers = new Set(
    (
      await prisma.stamp.findMany({
        where: { communityId: winnerId },
        select: { userId: true },
      })
    ).map((s) => s.userId),
  );
  const loserStamps = await prisma.stamp.findMany({
    where: { communityId: loserId },
    select: { id: true, userId: true },
  });
  const stampDupes = loserStamps
    .filter((s) => winnerStampUsers.has(s.userId))
    .map((s) => s.id);
  if (stampDupes.length) {
    await prisma.stamp.deleteMany({ where: { id: { in: stampDupes } } });
  }
  await prisma.stamp.updateMany({
    where: { communityId: loserId },
    data: { communityId: winnerId },
  });

  const winnerFavUsers = new Set(
    (
      await prisma.favorite.findMany({
        where: { type: "community", targetId: winnerId },
        select: { userId: true },
      })
    ).map((f) => f.userId),
  );
  const loserFavs = await prisma.favorite.findMany({
    where: { type: "community", targetId: loserId },
    select: { id: true, userId: true },
  });
  const favDupes = loserFavs
    .filter((f) => winnerFavUsers.has(f.userId))
    .map((f) => f.id);
  if (favDupes.length) {
    await prisma.favorite.deleteMany({ where: { id: { in: favDupes } } });
  }
  await prisma.favorite.updateMany({
    where: { type: "community", targetId: loserId },
    data: { targetId: winnerId },
  });

  const winnerItems = await prisma.collectionItem.findMany({
    where: { type: "community", targetId: winnerId },
    select: { collectionId: true },
  });
  const winnerCollections = new Set(winnerItems.map((i) => i.collectionId));
  const loserItems = await prisma.collectionItem.findMany({
    where: { type: "community", targetId: loserId },
    select: { id: true, collectionId: true },
  });
  const itemDupes = loserItems
    .filter((i) => winnerCollections.has(i.collectionId))
    .map((i) => i.id);
  if (itemDupes.length) {
    await prisma.collectionItem.deleteMany({ where: { id: { in: itemDupes } } });
  }
  await prisma.collectionItem.updateMany({
    where: { type: "community", targetId: loserId },
    data: { targetId: winnerId },
  });

  await prisma.journalEntry.updateMany({
    where: { communityId: loserId },
    data: { communityId: winnerId },
  });

  await prisma.community.delete({ where: { id: loserId } });
  console.log(`    moved pois=${pois.count}`);
}

async function moveCommunity(id: string, lat: number, lng: number, note: string) {
  const rows = await prisma.$queryRawUnsafe<
    { id: string; name: string; lat: number; lng: number }[]
  >(
    `
    SELECT id, name,
      ST_Y(ST_Centroid(boundary)) AS lat,
      ST_X(ST_Centroid(boundary)) AS lng
    FROM "Community"
    WHERE id = $1 AND boundary IS NOT NULL
    `,
    id,
  );
  const row = rows[0];
  if (!row) {
    console.log(`  skip move ${id} (missing)`);
    return;
  }
  console.log(
    `  ${id} "${row.name}" ${Number(row.lat).toFixed(5)},${Number(row.lng).toFixed(5)} → ${lat},${lng} (${note})`,
  );
  if (!apply) return;

  await prisma.$executeRawUnsafe(
    `
    UPDATE "Community"
    SET boundary = ST_Translate(
      boundary,
      $1 - ST_X(ST_Centroid(boundary)),
      $2 - ST_Y(ST_Centroid(boundary))
    )
    WHERE id = $3
    `,
    lng,
    lat,
    id,
  );
}

async function main() {
  console.log(apply ? "APPLY MODE" : "DRY RUN (pass --apply to write)");

  console.log("\nMerges");
  for (const [loser, winner] of Object.entries(MERGES)) {
    await mergeInto(loser, winner);
  }

  console.log("\nMoves");
  for (const move of MOVES) {
    await moveCommunity(move.id, move.lat, move.lng, move.note);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
