/**
 * Dishes that name a cuisine even when the restaurant's name does not.
 * Used at search time so "fufu" finds West African restaurants.
 */
const DISH_CUISINES: { phrase: RegExp; ethnicities: string[] }[] = [
  {
    phrase: /\bfu+fu+\b|\bfoufou\b|\bfoo[\s-]?foo\b/i,
    ethnicities: ["ghanaian", "nigerian", "west_african", "liberian"],
  },
  {
    phrase: /\begusi\b|\bsuya\b|\bamala\b|\beba\b|\bgarri\b|\bpounded yam\b/i,
    ethnicities: ["nigerian", "west_african"],
  },
  {
    phrase: /\bbanku\b|\bkenkey\b|\bwaakye\b/i,
    ethnicities: ["ghanaian", "west_african"],
  },
  {
    phrase: /\bjollof\b/i,
    ethnicities: ["ghanaian", "nigerian", "senegalese", "west_african"],
  },
  {
    phrase: /\bthieboudienne\b|\bthieb\b|\byassa\b/i,
    ethnicities: ["senegalese", "west_african"],
  },
  {
    phrase: /\binjera\b/i,
    ethnicities: ["ethiopian"],
  },
];

/** Ethnicity slugs a search phrase is asking for. Empty when it names no dish. */
export function ethnicitiesForDishQuery(query: string): string[] {
  const text = query.trim();
  if (text.length < 3) return [];
  const ids: string[] = [];
  for (const row of DISH_CUISINES) {
    if (!row.phrase.test(text)) continue;
    for (const id of row.ethnicities) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}
