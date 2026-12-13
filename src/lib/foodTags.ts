/**
 * Controlled dish and meal tags. Culture stays on `ethnicities`.
 * These labels are generated from names, Yelp categories, and dish text.
 */
const FOOD_TAG_RULES: { id: string; label: string; match: RegExp }[] = [
  {
    id: "soup_dumplings",
    label: "soup dumplings",
    match: /xiao long bao|soup dumpling|\bxlb\b/i,
  },
  { id: "dim_sum", label: "dim sum", match: /dim.?sum/i },
  {
    id: "dumplings",
    label: "dumplings",
    match: /dumpling|gyoza|mandu|momo\b|pierogi/i,
  },
  { id: "momo", label: "momo", match: /\bmomo\b/i },
  { id: "bbq", label: "bbq", match: /\bbbq\b|barbecue|korean bbq/i },
  { id: "jollof", label: "jollof", match: /\bjollof\b/i },
  { id: "jerk", label: "jerk", match: /\bjerk\b/i },
  { id: "pho", label: "pho", match: /\bpho\b/i },
  { id: "ramen", label: "ramen", match: /\bramen\b/i },
  { id: "sushi", label: "sushi", match: /\bsushi\b/i },
  { id: "shawarma", label: "shawarma", match: /\bshawarma\b/i },
  { id: "falafel", label: "falafel", match: /\bfalafel\b/i },
  { id: "tacos", label: "tacos", match: /\btacos?\b|taqueria/i },
  { id: "dosa", label: "dosa", match: /\bdosa\b/i },
  { id: "roti", label: "roti", match: /\broti\b/i },
  { id: "pupusas", label: "pupusas", match: /\bpupusas?\b|pupuseria/i },
  { id: "ceviche", label: "ceviche", match: /\bceviche\b/i },
  { id: "arepas", label: "arepas", match: /\barepas?\b/i },
  { id: "empanadas", label: "empanadas", match: /\bempanadas?\b/i },
  { id: "koshari", label: "koshari", match: /\bkoshari\b|\bkoshary\b/i },
  { id: "mandi", label: "mandi", match: /\bmandi\b/i },
  { id: "saltah", label: "saltah", match: /\bsaltah\b/i },
  { id: "masgouf", label: "masgouf", match: /\bmasgouf\b|\bmasgoof\b/i },
  { id: "quzi", label: "quzi", match: /\bquzi\b|\bqoozi\b/i },
  { id: "byrek", label: "byrek", match: /\bbyrek\b/i },
  { id: "qofte", label: "qofte", match: /\bqofte\b/i },
  { id: "cevapi", label: "cevapi", match: /ćevapi|\bcevapi\b/i },
  { id: "pierogi", label: "pierogi", match: /\bpierogi\b/i },
  { id: "bacalhau", label: "bacalhau", match: /\bbacalhau\b/i },
  { id: "feijoada", label: "feijoada", match: /\bfeijoada\b/i },
  { id: "kebab", label: "kebab", match: /\bkebabs?\b|\bkabobs?\b/i },
  { id: "biryani", label: "biryani", match: /\bbiryani\b/i },
  { id: "noodles", label: "noodles", match: /\bnoodles?\b/i },
  { id: "bao", label: "bao", match: /\bbao\b|shengjian/i },
  { id: "hotpot", label: "hotpot", match: /hot.?pot/i },
  { id: "curry", label: "curry", match: /\bcurry\b/i },
  { id: "pizza", label: "pizza", match: /\bpizza\b/i },
  { id: "pasta", label: "pasta", match: /\bpasta\b/i },
];

const MAX_TAGS = 8;

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

export function foodTagLabel(id: string): string {
  return FOOD_TAG_RULES.find((rule) => rule.id === id)?.label ?? id.replaceAll("_", " ");
}

export function foodTagLabels(ids: string[]): string[] {
  return ids.map((id) => foodTagLabel(id));
}

/** Tags mentioned by a name, category, or dish description. */
export function foodTagsFromText(text: string): string[] {
  const folded = fold(text);
  const ids: string[] = [];
  for (const rule of FOOD_TAG_RULES) {
    if (!rule.match.test(folded) || ids.includes(rule.id)) continue;
    ids.push(rule.id);
    if (ids.length >= MAX_TAGS) break;
  }
  return ids;
}

export function foodTagsFromParts(
  parts: Array<string | null | undefined>,
): string[] {
  return foodTagsFromText(parts.filter((part) => part && part.trim()).join(" "));
}

/** Tags a search phrase is asking for. Empty when the phrase names none. */
export function foodTagIdsMatchingQuery(query: string): string[] {
  const folded = fold(query.trim().toLowerCase());
  if (folded.length < 3) return [];
  const ids: string[] = [];
  for (const rule of FOOD_TAG_RULES) {
    const label = rule.label.toLowerCase();
    const spaced = rule.id.replaceAll("_", " ");
    if (
      rule.match.test(folded) ||
      label.includes(folded) ||
      folded.includes(label) ||
      spaced.includes(folded)
    ) {
      ids.push(rule.id);
    }
  }
  return ids;
}
