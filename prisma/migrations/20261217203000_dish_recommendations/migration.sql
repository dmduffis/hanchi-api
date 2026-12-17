-- Restaurant-dish tags and one recommendation per person.
ALTER TABLE "Dish" ADD COLUMN "nameKey" TEXT;
ALTER TABLE "Dish" ADD COLUMN "category" TEXT;
ALTER TABLE "Dish" ADD COLUMN "note" TEXT;
ALTER TABLE "Dish" ADD COLUMN "lastReportedAt" TIMESTAMP(3);
ALTER TABLE "Dish" ADD COLUMN "contributorId" TEXT;

UPDATE "Dish"
SET "nameKey" = lower(regexp_replace(btrim("name"), '[^[:alnum:]]+', '', 'g'));

UPDATE "Dish"
SET "nameKey" = "id"
WHERE "nameKey" IS NULL OR "nameKey" = '';

WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY "poiId", "nameKey" ORDER BY id) AS n
  FROM "Dish"
)
UPDATE "Dish" AS d
SET "nameKey" = d."nameKey" || '-' || d.id
FROM ranked AS r
WHERE d.id = r.id AND r.n > 1;

ALTER TABLE "Dish" ALTER COLUMN "nameKey" SET NOT NULL;

CREATE UNIQUE INDEX "Dish_poiId_nameKey_key" ON "Dish"("poiId", "nameKey");
CREATE INDEX "Dish_contributorId_idx" ON "Dish"("contributorId");

ALTER TABLE "Dish" ADD CONSTRAINT "Dish_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "JournalDish" (
    "journalId" TEXT NOT NULL,
    "dishId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalDish_pkey" PRIMARY KEY ("journalId","dishId")
);

CREATE INDEX "JournalDish_dishId_idx" ON "JournalDish"("dishId");
CREATE INDEX "JournalDish_journalId_position_idx" ON "JournalDish"("journalId", "position");

ALTER TABLE "JournalDish" ADD CONSTRAINT "JournalDish_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JournalDish" ADD CONSTRAINT "JournalDish_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DishRecommend" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dishId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DishRecommend_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DishRecommend_userId_dishId_key" ON "DishRecommend"("userId", "dishId");
CREATE INDEX "DishRecommend_dishId_createdAt_idx" ON "DishRecommend"("dishId", "createdAt");

ALTER TABLE "DishRecommend" ADD CONSTRAINT "DishRecommend_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DishRecommend" ADD CONSTRAINT "DishRecommend_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE CASCADE ON UPDATE CASCADE;
