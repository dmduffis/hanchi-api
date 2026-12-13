import fs from "fs";
import path from "path";

const MODEL = "text-embedding-3-small";
const DIMENSIONS = 512;
const CACHE_MAX = 100;

let siblingKey: string | null = null;

/** Local apps sometimes store the key as OPEN_AI_KEY beside the API. */
function siblingOpenAiKey(): string {
  if (siblingKey != null) return siblingKey;
  siblingKey = "";
  const file = path.resolve(process.cwd(), "../hanchi-mobile/.env");
  try {
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split(/\n/)) {
      const match = line.match(/^\s*(?:OPENAI_API_KEY|OPEN_AI_KEY)\s*=\s*(.*)$/);
      if (!match) continue;
      siblingKey = match[1].trim().replace(/^["']|["']$/g, "");
      if (siblingKey) break;
    }
  } catch {
    siblingKey = "";
  }
  return siblingKey;
}

const queryCache = new Map<string, number[]>();

type EmbeddingResponse = {
  data?: { index: number; embedding: number[] }[];
};

/** Server key. OPEN_AI_KEY is the name already used in local env files. */
export function openaiApiKey(): string {
  return (
    process.env.OPENAI_API_KEY?.trim() ||
    process.env.OPEN_AI_KEY?.trim() ||
    siblingOpenAiKey()
  );
}

function cacheGet(key: string): number[] | undefined {
  const hit = queryCache.get(key);
  if (!hit) return undefined;
  queryCache.delete(key);
  queryCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: number[]) {
  if (queryCache.has(key)) queryCache.delete(key);
  queryCache.set(key, value);
  while (queryCache.size > CACHE_MAX) {
    const oldest = queryCache.keys().next().value;
    if (oldest == null) break;
    queryCache.delete(oldest);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One embedding per input, or nulls when the API key is unset or the call fails. */
export async function embedTexts(
  inputs: string[],
): Promise<Array<number[] | null>> {
  const cleaned = inputs.map((text) => text.trim());
  const empty: Array<number[] | null> = cleaned.map(() => null);
  const key = openaiApiKey();
  if (!key || cleaned.every((text) => text.length === 0)) return empty;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: MODEL,
          input: cleaned.map((text) => text || " "),
          dimensions: DIMENSIONS,
        }),
      });
      if (response.status === 429 || response.status >= 500) {
        const detail = (await response.json().catch(() => null)) as {
          error?: { code?: string; type?: string };
        } | null;
        const code = detail?.error?.code || detail?.error?.type || "";
        if (
          code === "insufficient_quota" ||
          code === "credit_balance_exhausted" ||
          detail?.error?.type === "insufficient_quota"
        ) {
          console.warn("embedding request failed", response.status, code || "insufficient_quota");
          return empty;
        }
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 60_000)
            : Math.min(60_000, 2000 * 2 ** attempt);
        console.warn("embedding request failed", response.status, "retrying");
        await sleep(wait);
        continue;
      }
      if (!response.ok) {
        console.warn("embedding request failed", response.status);
        return empty;
      }
      const body = (await response.json()) as EmbeddingResponse;
      const out = empty.slice();
      for (const row of body.data ?? []) {
        if (Array.isArray(row.embedding) && row.embedding.length === DIMENSIONS) {
          out[row.index] = row.embedding;
        }
      }
      return out;
    } catch (err) {
      console.warn("embedding request failed", err);
      await sleep(Math.min(60_000, 2000 * 2 ** attempt));
    }
  }
  return empty;
}

export function vectorLiteral(values: number[]): string {
  return `[${values.join(",")}]`;
}

/** Cached query embedding. Null when embeddings are unavailable. */
export async function embedQuery(text: string): Promise<number[] | null> {
  const key = text.trim().toLowerCase();
  if (!key) return null;
  const cached = cacheGet(key);
  if (cached) return cached;
  const [vector] = await embedTexts([key]);
  if (!vector) return null;
  cacheSet(key, vector);
  return vector;
}
