/**
 * Embed catalog rows that already have search text and no vector.
 *
 * Usage: npx tsx scripts/backfill-embeddings.ts
 */
import "dotenv/config";
import { backfillMissingEmbeddings } from "../src/lib/searchIndex";
import { prisma } from "../src/lib/prisma";

async function main() {
  await backfillMissingEmbeddings();
  console.log("Missing embedding backfill finished.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
