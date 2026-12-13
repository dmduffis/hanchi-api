-- Hybrid search: trigram names, full text, and pgvector embeddings.
-- Supabase installs vector in the extensions schema; search_path usually
-- includes it. Fall back to a schema-qualified type if `vector` is hidden.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "Community" ADD COLUMN IF NOT EXISTS "searchText" TEXT;
ALTER TABLE "Community" ADD COLUMN IF NOT EXISTS fts tsvector;
ALTER TABLE "Community" ADD COLUMN IF NOT EXISTS embedding vector(512);

ALTER TABLE "Poi" ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE "Poi" ADD COLUMN IF NOT EXISTS "foodTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Poi" ADD COLUMN IF NOT EXISTS "searchText" TEXT;
ALTER TABLE "Poi" ADD COLUMN IF NOT EXISTS fts tsvector;
ALTER TABLE "Poi" ADD COLUMN IF NOT EXISTS embedding vector(512);

ALTER TABLE "Dish" ADD COLUMN IF NOT EXISTS "searchText" TEXT;
ALTER TABLE "Dish" ADD COLUMN IF NOT EXISTS fts tsvector;
ALTER TABLE "Dish" ADD COLUMN IF NOT EXISTS embedding vector(512);

ALTER TABLE "JournalEntry" ADD COLUMN IF NOT EXISTS "searchText" TEXT;
ALTER TABLE "JournalEntry" ADD COLUMN IF NOT EXISTS fts tsvector;
ALTER TABLE "JournalEntry" ADD COLUMN IF NOT EXISTS embedding vector(512);

CREATE INDEX IF NOT EXISTS "Poi_state_idx" ON "Poi" (state);
CREATE INDEX IF NOT EXISTS "Poi_foodTags_idx" ON "Poi" USING GIN ("foodTags");

CREATE INDEX IF NOT EXISTS "Community_fts_idx" ON "Community" USING GIN (fts);
CREATE INDEX IF NOT EXISTS "Poi_fts_idx" ON "Poi" USING GIN (fts);
CREATE INDEX IF NOT EXISTS "Dish_fts_idx" ON "Dish" USING GIN (fts);
CREATE INDEX IF NOT EXISTS "JournalEntry_fts_idx" ON "JournalEntry" USING GIN (fts);

CREATE INDEX IF NOT EXISTS "Community_name_trgm_idx" ON "Community" USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Poi_name_trgm_idx" ON "Poi" USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Dish_name_trgm_idx" ON "Dish" USING GIN (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "Community_embedding_hnsw" ON "Community" USING hnsw (embedding vector_ip_ops);
CREATE INDEX IF NOT EXISTS "Poi_embedding_hnsw" ON "Poi" USING hnsw (embedding vector_ip_ops);
CREATE INDEX IF NOT EXISTS "Dish_embedding_hnsw" ON "Dish" USING hnsw (embedding vector_ip_ops);
CREATE INDEX IF NOT EXISTS "JournalEntry_embedding_hnsw" ON "JournalEntry" USING hnsw (embedding vector_ip_ops);
