import { embedTexts, openaiApiKey, vectorLiteral } from "./embeddings";
import { foodTagLabels, foodTagsFromParts } from "./foodTags";
import { prisma } from "./prisma";
import { stateFromAddress } from "./stateFromAddress";

const EMBED_BATCH = 64;
const BACKFILL_PAGE = 200;

function pgTextArray(values: string[]): string {
  if (values.length === 0) return "{}";
  return `{${values
    .map((value) => `"${value.replace(/[\\"]/g, "\\$&")}"`)
    .join(",")}}`;
}

const pending = {
  poi: new Set<string>(),
  dish: new Set<string>(),
  community: new Set<string>(),
  journal: new Set<string>(),
};

function queue(
  bucket: Set<string>,
  id: string,
) {
  bucket.add(id);
}

async function writeEmbedding(
  table: "Poi" | "Dish" | "Community" | "JournalEntry",
  id: string,
  vector: number[],
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE "${table}" SET embedding = $2::vector WHERE id = $1`,
    id,
    vectorLiteral(vector),
  );
}

async function embedQueued(
  table: "Poi" | "Dish" | "Community" | "JournalEntry",
  ids: string[],
): Promise<void> {
  if (ids.length === 0 || !openaiApiKey()) return;
  let written = 0;
  for (let i = 0; i < ids.length; i += EMBED_BATCH) {
    const slice = ids.slice(i, i + EMBED_BATCH);
    const rows = await prisma.$queryRawUnsafe<{ id: string; searchText: string | null }[]>(
      `SELECT id, "searchText" FROM "${table}" WHERE id = ANY($1::text[])`,
      slice,
    );
    const byId = new Map(rows.map((row) => [row.id, row.searchText ?? ""]));
    const texts = slice.map((id) => byId.get(id) ?? "");
    let vectors = await embedTexts(texts);
    if (vectors.every((vector) => !vector)) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      vectors = await embedTexts(texts);
    }
    for (let n = 0; n < slice.length; n += 1) {
      const vector = vectors[n];
      const id = slice[n];
      if (!vector || !id) continue;
      await writeEmbedding(table, id, vector);
      written += 1;
    }
    if (written > 0 && written % 640 < EMBED_BATCH) {
      console.log(`Embedded ${written} ${table} rows`);
    }
  }
}

async function embedMissing(
  table: "Poi" | "Dish" | "Community" | "JournalEntry",
): Promise<void> {
  if (!openaiApiKey()) return;
  for (;;) {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM "${table}" WHERE embedding IS NULL AND coalesce("searchText", '') <> '' ORDER BY id LIMIT ${EMBED_BATCH}`,
    );
    if (rows.length === 0) return;
    const before = rows.map((row) => row.id);
    await embedQueued(table, before);
    const still = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM "${table}" WHERE id = ANY($1::text[]) AND embedding IS NULL`,
      before,
    );
    if ((still[0]?.n ?? 0) === before.length) {
      console.warn(`Stopped embedding ${table}; a batch did not save`);
      return;
    }
  }
}

/** Refresh name, tags, state, and keyword vector. Queues the embedding. */
export async function indexPoiLexical(poiId: string): Promise<void> {
  const poi = await prisma.poi.findUnique({
    where: { id: poiId },
    include: {
      dishes: { select: { id: true, name: true, description: true } },
      community: { select: { name: true, neighborhood: true, city: true } },
    },
  });
  if (!poi) return;

  const tags = foodTagsFromParts([
    poi.name,
    poi.category,
    ...poi.dishes.flatMap((dish) => [dish.name, dish.description]),
  ]);
  const text = [
    poi.name,
    poi.category,
    poi.ethnicities.join(" "),
    foodTagLabels(tags).join(" "),
    poi.community?.name,
    poi.community?.neighborhood,
    poi.community?.city,
    poi.address,
    ...poi.dishes.map((dish) => [dish.name, dish.description].filter(Boolean).join(" ")),
  ]
    .filter((part) => part && part.trim())
    .join("\n");

  await prisma.$executeRawUnsafe(
    `
    UPDATE "Poi"
    SET state = $2,
        "foodTags" = $3::text[],
        "searchText" = $4,
        fts = to_tsvector('english', $4)
    WHERE id = $1
    `,
    poi.id,
    stateFromAddress(poi.address),
    pgTextArray(tags),
    text,
  );
  queue(pending.poi, poi.id);

  for (const dish of poi.dishes) {
    await indexDishLexical(dish.id, {
      name: dish.name,
      description: dish.description,
      poiName: poi.name,
      category: poi.category,
      tags,
    });
  }
}

export async function indexDishLexical(
  dishId: string,
  known?: {
    name: string;
    description: string | null;
    poiName: string;
    category: string;
    tags: string[];
  },
): Promise<void> {
  let name = known?.name;
  let description = known?.description ?? null;
  let poiName = known?.poiName;
  let category = known?.category;
  let tags = known?.tags;

  if (!name || !poiName || !category || !tags) {
    const dish = await prisma.dish.findUnique({
      where: { id: dishId },
      include: {
        poi: { select: { name: true, category: true, foodTags: true } },
      },
    });
    if (!dish) return;
    name = dish.name;
    description = dish.description;
    poiName = dish.poi.name;
    category = dish.poi.category;
    tags = dish.poi.foodTags ?? [];
  }

  const text = [name, description, poiName, category, foodTagLabels(tags).join(" ")]
    .filter((part) => part && part.trim())
    .join("\n");

  await prisma.$executeRawUnsafe(
    `
    UPDATE "Dish"
    SET "searchText" = $2,
        fts = to_tsvector('english', $2)
    WHERE id = $1
    `,
    dishId,
    text,
  );
  queue(pending.dish, dishId);
}

export async function indexCommunityLexical(communityId: string): Promise<void> {
  const community = await prisma.community.findUnique({
    where: { id: communityId },
    select: { id: true, name: true, neighborhood: true, city: true, description: true },
  });
  if (!community) return;
  const core = community.name.replace(/\s+in\s+.+$/i, "").trim();
  const text = [
    core,
    community.name,
    community.neighborhood,
    community.city,
    community.description,
  ]
    .filter((part) => part && part.trim())
    .join("\n");

  await prisma.$executeRawUnsafe(
    `
    UPDATE "Community"
    SET "searchText" = $2,
        fts = to_tsvector('english', $2)
    WHERE id = $1
    `,
    community.id,
    text,
  );
  queue(pending.community, community.id);
}

/** Note plus the linked place, so a moment inherits that restaurant's food tags. */
export async function indexJournalLexical(entryId: string): Promise<void> {
  const entry = await prisma.journalEntry.findUnique({
    where: { id: entryId },
    include: {
      user: { select: { displayName: true } },
      community: { select: { name: true, neighborhood: true, city: true } },
      poi: { select: { name: true, category: true, foodTags: true } },
    },
  });
  if (!entry) return;
  const text = [
    entry.note,
    entry.user.displayName,
    entry.community?.name,
    entry.community?.neighborhood,
    entry.community?.city,
    entry.poi?.name,
    entry.poi?.category,
    foodTagLabels(entry.poi?.foodTags ?? []).join(" "),
  ]
    .filter((part) => part && part.trim())
    .join("\n");

  await prisma.$executeRawUnsafe(
    `
    UPDATE "JournalEntry"
    SET "searchText" = $2,
        fts = to_tsvector('english', $2)
    WHERE id = $1
    `,
    entry.id,
    text,
  );
  queue(pending.journal, entry.id);
}

/** Embed whatever lexical updates have queued since the last flush. */
export async function flushSearchEmbeddings(): Promise<void> {
  const pois = [...pending.poi];
  const dishes = [...pending.dish];
  const communities = [...pending.community];
  const journals = [...pending.journal];
  pending.poi.clear();
  pending.dish.clear();
  pending.community.clear();
  pending.journal.clear();
  await embedQueued("Poi", pois);
  await embedQueued("Dish", dishes);
  await embedQueued("Community", communities);
  await embedQueued("JournalEntry", journals);
}

/** Embed rows that still have keyword text and no vector. */
export async function backfillMissingEmbeddings(): Promise<void> {
  await embedMissing("Community");
  await embedMissing("Poi");
  await embedMissing("Dish");
  await embedMissing("JournalEntry");
}

function poiSearchText(poi: {
  name: string;
  category: string;
  address: string | null;
  ethnicities: string[];
  dishes: { name: string; description: string | null }[];
  community: { name: string; neighborhood: string; city: string } | null;
}, tags: string[]): string {
  return [
    poi.name,
    poi.category,
    poi.ethnicities.join(" "),
    foodTagLabels(tags).join(" "),
    poi.community?.name,
    poi.community?.neighborhood,
    poi.community?.city,
    poi.address,
    ...poi.dishes.map((dish) => [dish.name, dish.description].filter(Boolean).join(" ")),
  ]
    .filter((part) => part && part.trim())
    .join("\n");
}

/** Fill keyword fields for the catalog. Embeddings run after, when a key is set. */
export async function backfillSearchIndex(): Promise<void> {
  const communities = await prisma.community.findMany({ select: { id: true } });
  for (const row of communities) {
    await indexCommunityLexical(row.id);
  }

  let cursor: string | undefined;
  let indexed = 0;
  for (;;) {
    const pois = await prisma.poi.findMany({
      take: BACKFILL_PAGE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: "asc" },
      include: {
        dishes: { select: { id: true, name: true, description: true } },
        community: { select: { name: true, neighborhood: true, city: true } },
      },
    });
    if (pois.length === 0) break;
    cursor = pois[pois.length - 1]?.id;
    await prisma.$transaction(
      pois.map((poi) => {
        const tags = foodTagsFromParts([
          poi.name,
          poi.category,
          ...poi.dishes.flatMap((dish) => [dish.name, dish.description]),
        ]);
        const text = poiSearchText(poi, tags);
        return prisma.$executeRawUnsafe(
          `
          UPDATE "Poi"
          SET state = $2,
              "foodTags" = $3::text[],
              "searchText" = $4,
              fts = to_tsvector('english', $4)
          WHERE id = $1
          `,
          poi.id,
          stateFromAddress(poi.address),
          pgTextArray(tags),
          text,
        );
      }),
      { timeout: 60_000 },
    );
    for (const poi of pois) queue(pending.poi, poi.id);
    for (const poi of pois) {
      const tags = foodTagsFromParts([
        poi.name,
        poi.category,
        ...poi.dishes.flatMap((dish) => [dish.name, dish.description]),
      ]);
      for (const dish of poi.dishes) {
        await indexDishLexical(dish.id, {
          name: dish.name,
          description: dish.description,
          poiName: poi.name,
          category: poi.category,
          tags,
        });
      }
    }
    indexed += pois.length;
    console.log(`Indexed ${indexed} restaurants`);
  }

  const journals = await prisma.journalEntry.findMany({ select: { id: true } });
  for (const row of journals) {
    await indexJournalLexical(row.id);
  }
  await flushSearchEmbeddings();
  await embedMissing("Community");
  await embedMissing("Poi");
  await embedMissing("Dish");
  await embedMissing("JournalEntry");
}
