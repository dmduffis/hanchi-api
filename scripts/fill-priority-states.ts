/**
 * Add Wikipedia enclaves for the top documented states, then link restaurants.
 * One run spends a Yelp call budget and saves progress, so it can continue
 * over the next few days.
 *
 * Usage:
 *   npm run communities:fill-states
 *   npm run communities:fill-states -- --status
 *   npm run communities:fill-states -- --dry-run --budget 200
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import {
  DEFAULT_COMMUNITY_SYNC_RADIUS_M,
  effectiveDelta,
} from "../src/lib/communityBounds";
import { WIKI_COMMUNITY_SEARCH_TERMS } from "../src/data/wikipediaYelpMeta";
import { YelpRateLimitError } from "../src/lib/yelp";
import { syncYelpForCommunity } from "../src/lib/yelpSync";
import {
  isBoilerplateWikiDescription,
  isBrandedEnclaveName,
  isJunkWikiCommunity,
  isWeakPlaceInCityName,
  isXinXName,
} from "../src/lib/wikiCommunityQuality";

const READY_PATH = path.join(__dirname, "data", "wikipedia-enclaves-ready.json");
const PROGRESS_PATH = path.join(
  __dirname,
  "data",
  "priority-state-fill-progress.json",
);

/** Documented-enclave ranking. Lower rank is filled first. */
const STATES: { name: string; rank: number; test: (text: string) => boolean }[] =
  [
    { name: "New York", rank: 1, test: (t) => /\bnew york\b/i.test(t) },
    { name: "California", rank: 2, test: (t) => /\bcalifornia\b/i.test(t) },
    { name: "Illinois", rank: 3, test: (t) => /\billinois\b/i.test(t) },
    { name: "Texas", rank: 4, test: (t) => /\btexas\b/i.test(t) },
    { name: "Florida", rank: 5, test: (t) => /\bflorida\b/i.test(t) },
    {
      name: "Massachusetts",
      rank: 6,
      test: (t) => /\bmassachusetts\b/i.test(t),
    },
    {
      name: "Pennsylvania",
      rank: 6,
      test: (t) => /\bpennsylvania\b/i.test(t),
    },
    { name: "New Jersey", rank: 8, test: (t) => /\bnew jersey\b/i.test(t) },
    {
      name: "Virginia",
      rank: 9,
      test: (t) => /\bvirginia\b/i.test(t) && !/\bwest virginia\b/i.test(t),
    },
    { name: "Arizona", rank: 10, test: (t) => /\barizona\b/i.test(t) },
    { name: "Maryland", rank: 10, test: (t) => /\bmaryland\b/i.test(t) },
    {
      name: "North Carolina",
      rank: 10,
      test: (t) => /\bnorth carolina\b/i.test(t),
    },
    {
      name: "Georgia",
      rank: 13,
      test: (t) => /\bgeorgia\b/i.test(t) && !/\brepublic of georgia\b/i.test(t),
    },
    {
      name: "Washington",
      rank: 13,
      test: (t) =>
        /\bwashington\b/i.test(t) &&
        !/\b(district of columbia|washington,\s*d\.?c\.?|\bd\.?c\.?\b)/i.test(t),
    },
    { name: "Michigan", rank: 15, test: (t) => /\bmichigan\b/i.test(t) },
    {
      name: "District of Columbia",
      rank: 16,
      test: (t) =>
        /\b(district of columbia|washington,\s*d\.?c\.?|\bd\.?c\.?\b)/i.test(t),
    },
  ];

const HARD_JUNK =
  /citation needed|etimated|\bestimated\b|see also|\\-|_citation|and other areas|other parts of|much of |distribution of/i;

const DEFAULT_BUDGET = Number(process.env.YELP_DAILY_SYNC_BUDGET ?? 200);

type ReadyEnclave = {
  id: string;
  name: string;
  neighborhood: string;
  city: string;
  description: string;
  heroEmoji: string;
  lat: number;
  lng: number;
  delta?: number;
  raw?: string;
  ethnicitySection?: string;
  yelpTerms?: string[] | null;
};

type ProgressFile = {
  updatedAt: string | null;
  completed: Record<
    string,
    { at: string; fetched: number; upserted: number; unassigned: number; calls: number }
  >;
  failed: Record<string, { at: string; error: string }>;
  days: { date: string; calls: number; synced: number; created: number; stoppedReason?: string }[];
};

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false },
  }),
});

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadProgress(): ProgressFile {
  if (!fs.existsSync(PROGRESS_PATH)) {
    return { updatedAt: null, completed: {}, failed: {}, days: [] };
  }
  return JSON.parse(fs.readFileSync(PROGRESS_PATH, "utf8")) as ProgressFile;
}

function saveProgress(progress: ProgressFile): void {
  progress.updatedAt = new Date().toISOString();
  fs.writeFileSync(PROGRESS_PATH, `${JSON.stringify(progress, null, 2)}\n`);
}

function matchState(text: string): { name: string; rank: number } | null {
  const dc = STATES.find((s) => s.name === "District of Columbia");
  if (dc?.test(text)) return { name: dc.name, rank: dc.rank };
  for (const state of STATES) {
    if (state.name === "District of Columbia") continue;
    if (state.test(text)) return { name: state.name, rank: state.rank };
  }
  return null;
}

function placeLabel(enclave: ReadyEnclave): string {
  const raw = (enclave.raw ?? enclave.name).split(",")[0] ?? enclave.name;
  return raw.replace(/\s+[–—-]\s*$/, "").replace(/\s+in\s+.+$/i, "").trim();
}

function displayName(enclave: ReadyEnclave, state: string): string {
  if (
    isBrandedEnclaveName(enclave.name) &&
    !isXinXName(enclave.name, enclave.neighborhood ?? "")
  ) {
    return enclave.name;
  }
  const place = placeLabel(enclave);
  if (!place) return enclave.name;
  return `${place} in ${state}`;
}

function descriptionFor(enclave: ReadyEnclave, name: string, state: string): string {
  if (
    enclave.description &&
    !isBoilerplateWikiDescription(enclave.description)
  ) {
    return enclave.description;
  }
  const culture = (enclave.ethnicitySection ?? "cultural").replace(/\(.*?\)/g, "").trim();
  return `${name} — ${culture} restaurants and markets in ${state}.`;
}

function squarePolygonWkt(lat: number, lng: number, delta: number): string {
  const minLng = lng - delta;
  const maxLng = lng + delta;
  const minLat = lat - delta;
  const maxLat = lat + delta;
  return `POLYGON((${minLng} ${minLat}, ${maxLng} ${minLat}, ${maxLng} ${maxLat}, ${minLng} ${maxLat}, ${minLng} ${minLat}))`;
}

function shouldSkip(enclave: ReadyEnclave): boolean {
  if (!Number.isFinite(enclave.lat) || !Number.isFinite(enclave.lng)) return true;
  const hay = `${enclave.id} ${enclave.name} ${enclave.city} ${enclave.raw ?? ""}`;
  if (HARD_JUNK.test(hay)) return true;
  if (isWeakPlaceInCityName(enclave.name)) return true;
  if (enclave.id.length > 70 && !isBrandedEnclaveName(enclave.name)) return true;
  const cityLevel = isXinXName(enclave.name, enclave.neighborhood ?? "");
  if (
    isJunkWikiCommunity({
      id: enclave.id,
      name: enclave.name,
      neighborhood: enclave.neighborhood,
      city: enclave.city,
    }) &&
    !cityLevel
  ) {
    return true;
  }
  return false;
}

function estimateCalls(id: string, enclave?: ReadyEnclave): number {
  const terms = WIKI_COMMUNITY_SEARCH_TERMS[id] ?? enclave?.yelpTerms ?? null;
  return Array.isArray(terms) && terms.length ? terms.length : 1;
}

function parseArgs(argv: string[]) {
  const status = argv.includes("--status");
  const dryRun = argv.includes("--dry-run");
  const budgetIdx = argv.indexOf("--budget");
  const budget =
    budgetIdx >= 0 && argv[budgetIdx + 1]
      ? Number(argv[budgetIdx + 1])
      : DEFAULT_BUDGET;
  return {
    status,
    dryRun,
    budget: Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_BUDGET,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const progress = loadProgress();
  const payload = JSON.parse(fs.readFileSync(READY_PATH, "utf8")) as {
    enclaves: ReadyEnclave[];
  };

  const poiRows = await prisma.$queryRawUnsafe<{ id: string; n: number }[]>(
    `SELECT "communityId" AS id, COUNT(*)::int AS n FROM "Poi" WHERE "communityId" IS NOT NULL GROUP BY 1`,
  );
  const poiById = new Map(poiRows.map((r) => [r.id, r.n]));
  const existing = await prisma.community.findMany({ select: { id: true } });
  const existingIds = new Set(existing.map((c) => c.id));

  type Job = ReadyEnclave & {
    state: string;
    rank: number;
    displayName: string;
    calls: number;
  };

  const jobs: Job[] = [];
  for (const enclave of payload.enclaves) {
    const state = matchState(`${enclave.city ?? ""} ${enclave.raw ?? ""} ${enclave.name ?? ""}`);
    if (!state) continue;
    if (shouldSkip(enclave)) continue;
    if (progress.completed[enclave.id]) continue;
    const pois = poiById.get(enclave.id) ?? 0;
    if (existingIds.has(enclave.id) && pois > 0) continue;
    jobs.push({
      ...enclave,
      state: state.name,
      rank: state.rank,
      displayName: displayName(enclave, state.name),
      calls: estimateCalls(enclave.id, enclave),
    });
  }

  jobs.sort((a, b) => a.rank - b.rank || a.state.localeCompare(b.state) || a.id.localeCompare(b.id));

  if (args.status || args.dryRun) {
    const byState = new Map<string, number>();
    for (const job of jobs) byState.set(job.state, (byState.get(job.state) ?? 0) + 1);
    console.log(`Priority-state queue: ${jobs.length}`);
    for (const [state, n] of byState) console.log(`  ${state}: ${n}`);
    if (args.dryRun) {
      let calls = 0;
      for (const job of jobs) {
        if (calls + job.calls > args.budget && calls > 0) break;
        console.log(`  would add ${job.displayName} (${job.id}) ~${job.calls} calls`);
        calls += job.calls;
      }
    }
    return;
  }

  const batch: Job[] = [];
  let planned = 0;
  for (const job of jobs) {
    if (planned + job.calls > args.budget && batch.length > 0) break;
    batch.push(job);
    planned += job.calls;
    if (job.calls > args.budget) break;
  }

  console.log(
    `Filling priority states: ${batch.length} enclaves today, ~${planned} Yelp calls, ${jobs.length - batch.length} left after today`,
  );

  let usedCalls = 0;
  let synced = 0;
  let created = 0;
  let stoppedReason: string | undefined;

  for (const job of batch) {
    if (usedCalls + job.calls > args.budget && synced > 0) {
      stoppedReason = "budget";
      break;
    }
    try {
      const name = job.displayName;
      const description = descriptionFor(job, name, job.state);
      if (!existingIds.has(job.id)) {
        await prisma.community.create({
          data: {
            id: job.id,
            name,
            neighborhood: job.neighborhood || `${placeLabel(job)}, ${job.state}`,
            city: job.state,
            description,
            heroEmoji: job.heroEmoji || "",
          },
        });
        await prisma.$executeRawUnsafe(
          `UPDATE "Community" SET boundary = ST_SetSRID(ST_GeomFromText($1), 4326) WHERE id = $2`,
          squarePolygonWkt(job.lat, job.lng, effectiveDelta(job.delta ?? 0.012)),
          job.id,
        );
        existingIds.add(job.id);
        created += 1;
      }

      const result = await syncYelpForCommunity(job.id, {
        radiusMeters: DEFAULT_COMMUNITY_SYNC_RADIUS_M,
        limit: 40,
      });
      usedCalls += job.calls;
      synced += 1;
      progress.completed[job.id] = {
        at: new Date().toISOString(),
        fetched: result.fetched,
        upserted: result.upserted,
        unassigned: result.unassigned,
        calls: job.calls,
      };
      delete progress.failed[job.id];
      console.log(
        `  ✓ ${name}: onEnclave=${result.upserted} unassigned=${result.unassigned} skipped=${result.skipped} (${usedCalls}/${args.budget} calls)`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      progress.failed[job.id] = { at: new Date().toISOString(), error: message };
      if (err instanceof YelpRateLimitError) {
        stoppedReason = "yelp-429";
        console.log(`  ✗ Yelp rate limit at ${job.id}`);
        break;
      }
      console.log(`  ✗ ${job.id}: ${message}`);
    }
    saveProgress(progress);
  }

  progress.days.push({
    date: todayUtc(),
    calls: usedCalls,
    synced,
    created,
    stoppedReason,
  });
  saveProgress(progress);
  console.log(
    `Done today. created=${created} synced=${synced} calls=${usedCalls}${stoppedReason ? ` (${stoppedReason})` : ""}. Remaining ≈ ${Math.max(jobs.length - synced, 0)}.`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
