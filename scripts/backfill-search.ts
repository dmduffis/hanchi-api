/**
 * Fill state, food tags, keyword documents, and embeddings for existing rows.
 *
 * Usage: npx tsx scripts/backfill-search.ts
 */
import "dotenv/config";
import { backfillSearchIndex } from "../src/lib/searchIndex";
import { prisma } from "../src/lib/prisma";

async function main() {
  await backfillSearchIndex();
  console.log("Search index backfill finished.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
