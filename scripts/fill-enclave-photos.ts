/**
 * Fill missing restaurant photos, then give each enclave a photo from one of
 * its restaurants.
 *
 * Usage: npx tsx scripts/fill-enclave-photos.ts
 */
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import {
  getYelpBusinessDetails,
  YelpRateLimitError,
} from "../src/lib/yelp";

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
        WHEN p.address ILIKE '%Apex%' THEN 0
        WHEN p.location IS NOT NULL
         AND ST_Y(p.location) BETWEEN 33.7 AND 36.7
         AND ST_X(p.location) BETWEEN -84.4 AND -75.4
        THEN 1
        WHEN p."communityId" IS NOT NULL THEN 2
        ELSE 3
      END,
      p.name
    LIMIT $1
    `,
    limit,
  );

  console.log(`Backfilling photos for ${missing.length} restaurants…`);
  let filled = 0;
  let skipped = 0;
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
      } else {
        skipped += 1;
      }
    } catch (err) {
      if (err instanceof YelpRateLimitError) throw err;
      skipped += 1;
      console.log(
        `  skip ${poi.name}: ${err instanceof Error ? err.message : err}`,
      );
    }
    await new Promise((r) => setTimeout(r, 160));
  }
  console.log(`Filled ${filled} photos, skipped ${skipped}.`);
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

async function main() {
  try {
    await backfillMissingPhotos(400);
  } catch (err) {
    if (err instanceof YelpRateLimitError) {
      console.error(
        `Yelp rate limit during photo backfill. remaining=${err.remaining} reset=${err.resetTime}`,
      );
    } else {
      throw err;
    }
  }

  const communityPhotos = await setCommunityPhotosFromRestaurants();
  console.log(`Set photos on ${communityPhotos} enclaves.`);

  const photos = await prisma.$queryRawUnsafe(
    `
    SELECT
      (SELECT COUNT(*)::int FROM "Poi" WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '') AS pois_with_photo,
      (SELECT COUNT(*)::int FROM "Poi" WHERE "imageUrl" IS NULL OR "imageUrl" = '') AS pois_without_photo,
      (SELECT COUNT(*)::int FROM "Community" WHERE "imageUrl" IS NOT NULL AND "imageUrl" <> '') AS communities_with_photo,
      (SELECT COUNT(*)::int FROM "Community") AS communities,
      (SELECT COUNT(*)::int FROM "Poi" WHERE address ILIKE '%Apex%' AND "imageUrl" IS NOT NULL AND "imageUrl" <> '') AS apex_with_photo,
      (SELECT COUNT(*)::int FROM "Poi" WHERE address ILIKE '%Apex%') AS apex_total
    `,
  );
  console.log("Photos", photos);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
