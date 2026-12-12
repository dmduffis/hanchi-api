/**
 * Upsert New Jersey enclaves without wiping existing data.
 * Then Yelp-sync each (~2–3 calls / enclave).
 *
 * Usage: npx tsx scripts/add-new-jersey-communities.ts
 *    or: npm run communities:add-nj
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import {
  DEFAULT_COMMUNITY_SYNC_RADIUS_M,
  effectiveDelta,
} from "../src/lib/communityBounds";
import { syncYelpForCommunity } from "../src/lib/yelpSync";
import { NEW_JERSEY_COMMUNITIES as COMMUNITIES } from "./data/new-jersey-communities";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

const needsSsl =
  /supabase\.(co|com)/.test(connectionString) ||
  connectionString.includes("sslmode=require");

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  }),
});

/**
 * Old Wikipedia rows the current list no longer treats as their own enclaves.
 * Edison and Plainsboro folded into Little India, Middlesex County.
 * Teterboro dropped off the Italy section.
 */
const JUNK_WIKI_IDS = [
  "edison-new-jersey",
  "plainsboro-township-new-jersey",
  "teterboro-new-jersey",
];

function squarePolygonWkt(lat: number, lng: number, delta: number): string {
  const minLng = lng - delta;
  const maxLng = lng + delta;
  const minLat = lat - delta;
  const maxLat = lat + delta;
  return `POLYGON((${minLng} ${minLat}, ${maxLng} ${minLat}, ${maxLng} ${maxLat}, ${minLng} ${maxLat}, ${minLng} ${minLat}))`;
}

async function main() {
  console.log(`Upserting ${COMMUNITIES.length} New Jersey enclaves…`);

  for (const c of COMMUNITIES) {
    await prisma.community.upsert({
      where: { id: c.id },
      create: {
        id: c.id,
        name: c.name,
        neighborhood: c.neighborhood,
        city: c.city,
        description: c.description,
        heroEmoji: c.heroEmoji,
      },
      update: {
        name: c.name,
        neighborhood: c.neighborhood,
        city: c.city,
        description: c.description,
        heroEmoji: c.heroEmoji,
      },
    });

    await prisma.$executeRawUnsafe(
      `UPDATE "Community" SET boundary = ST_SetSRID(ST_GeomFromText($1), 4326) WHERE id = $2`,
      squarePolygonWkt(c.lat, c.lng, effectiveDelta(c.delta)),
      c.id,
    );
    console.log(`  ✓ ${c.id}`);
  }

  console.log("\nRemoving superseded Wikipedia New Jersey rows…");
  for (const id of JUNK_WIKI_IDS) {
    const existing = await prisma.community.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) continue;
    await prisma.poi.updateMany({
      where: { communityId: id },
      data: { communityId: null },
    });
    await prisma.stamp.deleteMany({ where: { communityId: id } });
    await prisma.journalEntry.updateMany({
      where: { communityId: id },
      data: { communityId: null },
    });
    await prisma.community.delete({ where: { id } });
    console.log(`  ✕ ${id}`);
  }

  console.log("\nSyncing Yelp…");
  for (const c of COMMUNITIES) {
    const result = await syncYelpForCommunity(c.id, {
      radiusMeters: DEFAULT_COMMUNITY_SYNC_RADIUS_M,
      limit: 40,
    });
    console.log(
      `  ${result.communityId}: fetched=${result.fetched} onEnclave=${result.upserted} unassigned=${result.unassigned} skipped=${result.skipped}`,
    );
    await new Promise((r) => setTimeout(r, 400));
  }

  console.log("\nDone.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
