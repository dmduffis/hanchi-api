/**
 * Drop the broad "middle_eastern" label from restaurants.
 *
 * Restaurants that also match a specific ethnic group keep that group.
 * Restaurants that are only Middle Eastern / Mediterranean / shawarma
 * are removed — the app is for specific ethnic groups.
 *
 * Usage:
 *   npx tsx scripts/cleanup-generic-restaurants.ts           # dry-run
 *   npx tsx scripts/cleanup-generic-restaurants.ts --apply   # write
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { ethnicitiesFromText } from "../src/lib/ethnicities";

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false },
  }),
});

function uniqueSpecific(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (!id || id === "middle_eastern") continue;
    if (out.includes(id)) continue;
    out.push(id);
    if (out.length >= 2) break;
  }
  return out;
}

function stripMiddleEasternCategory(category: string): string {
  return category
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^middle[-\s]?eastern$/i.test(part))
    .join(", ");
}

function ethnicityLabel(id: string): string {
  return id
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

async function main() {
  const pois = await prisma.poi.findMany({
    where: {
      OR: [
        { ethnicities: { has: "middle_eastern" } },
        { category: { contains: "middle eastern", mode: "insensitive" } },
        { category: { contains: "middle-eastern", mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      name: true,
      category: true,
      ethnicities: true,
      communityId: true,
    },
  });

  const updates: {
    id: string;
    name: string;
    from: string[];
    to: string[];
    category: string;
  }[] = [];
  const removals: { id: string; name: string; category: string; communityId: string | null }[] =
    [];

  for (const poi of pois) {
    const kept = uniqueSpecific(poi.ethnicities);
    // Keep a specific group that's already on the restaurant. Only infer when
    // the row has nothing more specific than "middle eastern".
    const inferred = kept.length
      ? []
      : uniqueSpecific(ethnicitiesFromText(`${poi.name} ${poi.category}`));
    const next = uniqueSpecific([...kept, ...inferred]);
    let category = stripMiddleEasternCategory(poi.category);
    if (!category && next[0]) category = ethnicityLabel(next[0]);

    if (next.length === 0) {
      removals.push({
        id: poi.id,
        name: poi.name,
        category: poi.category,
        communityId: poi.communityId,
      });
      continue;
    }

    const ethnicityChanged =
      next.join("|") !== uniqueSpecific(poi.ethnicities).join("|") ||
      poi.ethnicities.includes("middle_eastern");
    const categoryChanged = category !== poi.category;
    if (!ethnicityChanged && !categoryChanged) continue;

    updates.push({
      id: poi.id,
      name: poi.name,
      from: poi.ethnicities,
      to: next,
      category,
    });
  }

  console.log(apply ? "Applying." : "Dry-run (pass --apply to write).");
  console.log(`scanned: ${pois.length}`);
  console.log(`retag: ${updates.length}`);
  console.log(`remove: ${removals.length}`);
  console.log("retag sample:");
  for (const row of updates.slice(0, 15)) {
    console.log(
      `  ${row.name} [${row.from.join("|")} -> ${row.to.join("|")}] ${row.category}`,
    );
  }
  console.log("remove sample:");
  for (const row of removals.slice(0, 20)) {
    console.log(`  ${row.name} | ${row.category} | ${row.communityId ?? "-"}`);
  }

  if (!apply) return;

  for (const row of updates) {
    await prisma.poi.update({
      where: { id: row.id },
      data: { ethnicities: row.to, category: row.category },
    });
  }

  const removeIds = removals.map((row) => row.id);
  if (removeIds.length) {
    const dishes = await prisma.dish.findMany({
      where: { poiId: { in: removeIds } },
      select: { id: true },
    });
    const dishIds = dishes.map((dish) => dish.id);
    await prisma.favorite.deleteMany({
      where: {
        OR: [
          { type: "restaurant", targetId: { in: removeIds } },
          ...(dishIds.length
            ? [{ type: "dish" as const, targetId: { in: dishIds } }]
            : []),
        ],
      },
    });
    await prisma.collectionItem.deleteMany({
      where: {
        OR: [
          { type: "restaurant", targetId: { in: removeIds } },
          ...(dishIds.length
            ? [{ type: "dish" as const, targetId: { in: dishIds } }]
            : []),
        ],
      },
    });
    await prisma.poi.deleteMany({ where: { id: { in: removeIds } } });
  }

  const left = await prisma.poi.count({
    where: { ethnicities: { has: "middle_eastern" } },
  });
  console.log(`remaining middle_eastern tags: ${left}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
