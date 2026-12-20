import type { YelpBusiness } from "./yelp";

/**
 * Map Yelp cuisine / category text → ethnicity slugs (max 2).
 * Flags are mapped on the client from these ids.
 */
const CATEGORY_ETHNICITY_RULES: { match: RegExp; id: string }[] = [
  { match: /\bkorean\b|k-?town/i, id: "korean" },
  { match: /\bjapanese\b|sushi|ramen|izakaya|udon/i, id: "japanese" },
  { match: /\btaiwanese\b|taiwan\b/i, id: "taiwanese" },
  {
    match:
      /\bcantonese\b|szechuan|sichuan|dim.?sum|shanghainese|hunan|fujian|chinese|chinatown/i,
    id: "chinese",
  },
  { match: /\bfilipino\b|pinoy\b/i, id: "filipino" },
  { match: /\bvietnamese\b|pho\b/i, id: "vietnamese" },
  { match: /\bthai\b/i, id: "thai" },
  { match: /\bindonesian\b/i, id: "indonesian" },
  { match: /\bmalaysian\b/i, id: "malaysian" },
  {
    match: /\bindian\b|south.?indian|north.?indian|chaat|tandoori/i,
    id: "indian",
  },
  { match: /\bpakistani\b|nihari|karahi/i, id: "pakistani" },
  { match: /\bbangladeshi\b|bengali\b/i, id: "bangladeshi" },
  { match: /\bnepalese\b|nepali\b|himalayan|tibetan|momo\b/i, id: "nepali" },
  { match: /\bafghani\b|afghan\b/i, id: "afghan" },
  { match: /\bmexican\b|taqueria|tex-mex/i, id: "mexican" },
  { match: /\bcolombian\b|bandeja/i, id: "colombian" },
  { match: /\bdominican\b/i, id: "dominican" },
  {
    match:
      /\becuadorian\b|ecuador\b|ecuatorian|guayaquil|azogue|hornado|encebollado|perla del pacifico|hueca|picanteria|manabita|cuenca/i,
    id: "ecuadorian",
  },
  { match: /\bperuvian\b/i, id: "peruvian" },
  { match: /\bvenezuelan\b|\bcachapas?\b/i, id: "venezuelan" },
  { match: /\bcuban\b/i, id: "cuban" },
  { match: /\bpuerto.?rican\b/i, id: "puerto_rican" },
  { match: /\bjamaican\b|jerk\b/i, id: "jamaican" },
  { match: /\bhaitian\b|griot\b/i, id: "haitian" },
  { match: /\btrinidad|tobago/i, id: "trinidadian" },
  {
    match: /\bguyanese|guyana\b|\bindo-?caribbean/i,
    id: "guyanese",
  },
  { match: /\bcaribbean\b|west.?indian/i, id: "caribbean" },
  {
    match: /\bsenegalese\b|senegal\b|thieboudienne|thieb\b|yassa\b|dibi\b|savane/i,
    id: "senegalese",
  },
  { match: /\bghanaian\b|ghana\b|accra\b|jollof|banku\b/i, id: "ghanaian" },
  { match: /\bliberian\b/i, id: "liberian" },
  { match: /\bethiopian\b|eritrean\b/i, id: "ethiopian" },
  { match: /\bnigerian\b/i, id: "nigerian" },
  { match: /\bsomali\b/i, id: "somali" },
  { match: /\bwest.?african|\bafrican\b/i, id: "west_african" },
  { match: /\begyptian\b|koshari\b|koshary\b/i, id: "egyptian" },
  { match: /\barmenian\b|\barmenia\b/i, id: "armenian" },
  { match: /\bkurdish\b|\bkurdistan\b|\bkurds\b/i, id: "kurdish" },
  { match: /\blebanese\b/i, id: "lebanese" },
  // Al-Sham is Greater Syria / Damascus, not Palestine.
  { match: /\bsyrian\b|\bal[- ]?sham\b/i, id: "syrian" },
  {
    // Nationality, cities, and dishes that are actually Palestinian.
    // Falafel, shawarma, and knafeh are Levantine — they are not a nationality.
    match:
      /\bpalestin\w*\b|\bfalasteen\b|\bfalastin\b|\bfilastin\b|\bgaza\b|\bghazza\b|\bnablus\b|\bnabulsi\b|\bramallah\b|\bjenin\b|\bmusakhan\b|\bmsakhan\b|\bmaqluba\b|\bmaqlouba\b|\bmakloubeh?\b|\bal[- ]?aqsa\b|\bal[- ]?quds\b/i,
    id: "palestinian",
  },
  {
    match:
      /\byemeni\b|\byemen\b|\byemenat\b|\baden\b|tihama|\bazal\b|sheeba|\bsheba\b|saltah|fahsa|fahsah|mandi\b|haneeth|bint.?al.?sahn|\bharaz\b|\bqahwah\b|hadram(?:out|aut|i)\b|hadhramaut|\balyemeni\b/i,
    id: "yemeni",
  },
  {
    // Obvious name / place / dish cues — Yelp often only tags these "Mediterranean".
    match:
      /\bchaldean\b|\bassyrian\b|\biraqi\b|\biraq\b|baghdad|mosul|basra|nineveh|ninawa|erbil|kirkuk|najaf|karbala|mesopotam|tigris|euphrates|\bfurat\b|rafidain|rafidyn|sumerian|\bmasgouf\b|\bmasgoof\b|\bquzi\b|\bqoozi\b/i,
    id: "iraqi",
  },
  { match: /\bmoroccan\b/i, id: "moroccan" },
  { match: /\bturkish\b/i, id: "turkish" },
  { match: /\biranian\b|persian\b/i, id: "iranian" },
  { match: /\bisraeli\b/i, id: "israeli" },
  {
    match: /\bjewish\b|\bkosher\b|\bhasidic\b|\bglatt\b|\bsatmar\b/i,
    id: "jewish",
  },
  {
    match: /\balbanian\b|cka ka qellu|çak?or|gurra\b|byrek|qofte\b/i,
    id: "albanian",
  },
  { match: /\bserbian\b|ćevapi|cevapi\b/i, id: "serbian" },
  { match: /\bbosnian\b|bosna\b/i, id: "bosnian" },
  { match: /\bcroatian\b/i, id: "croatian" },
  { match: /\bromanian\b/i, id: "romanian" },
  { match: /\bgreek\b/i, id: "greek" },
  { match: /\bitalian\b/i, id: "italian" },
  { match: /\bpolish\b|pierogi|kielbasa/i, id: "polish" },
  { match: /\bukrainian\b/i, id: "ukrainian" },
  {
    match: /\brussian\b|georgian\b|uzbekistan|uzbek|central.?asian/i,
    id: "russian",
  },
  { match: /\bgerman\b/i, id: "german" },
  { match: /\bfrench\b/i, id: "french" },
  { match: /\bspanish\b/i, id: "spanish" },
  {
    match:
      /\bportuguese\b|bacalhau|pastelaria|pastel de nata|portugalia|madeira\b/i,
    id: "portuguese",
  },
  { match: /\bbrazilian\b|churrascaria|feijoada/i, id: "brazilian" },
  {
    match: /\bsalvadoran\b|el salvador|pupusas?\b|pupuseria/i,
    id: "salvadoran",
  },
  {
    match: /\bguatemalan\b|guatemala\b|chapin\b/i,
    id: "guatemalan",
  },
  { match: /\bbritish\b|irish\b/i, id: "british" },
];

/**
 * Yelp often says only "Mediterranean", "Falafel", or "Middle Eastern".
 * These names are a specific cuisine anyway.
 */
const NAME_ETHNICITY_OVERRIDES: { match: RegExp; id: string }[] = [
  { match: /\btanoreen\b/i, id: "palestinian" },
  { match: /\bayat\b/i, id: "palestinian" },
  { match: /king of falafel/i, id: "palestinian" },
  { match: /\bruzana\b/i, id: "palestinian" },
  { match: /\bkaram restaurant\b/i, id: "lebanese" },
  { match: /\balsalam restaurant\b/i, id: "lebanese" },
  { match: /\bshaybani\b/i, id: "yemeni" },
  // Yelp often files these coffee shops as Coffee & Tea only.
  { match: /hannah'?s\s+(cafe|coffee)/i, id: "yemeni" },
  { match: /\bmokafe\b/i, id: "yemeni" },
  { match: /\bmotw\b/i, id: "yemeni" },
  { match: /\bfilli\b/i, id: "indian" },
  { match: /\bmamoun'?s?\b/i, id: "syrian" },
  { match: /antique garage/i, id: "turkish" },
  { match: /\b12 chairs\b/i, id: "israeli" },
  { match: /\b19 cleveland\b/i, id: "israeli" },
  { match: /\bshoo shoo\b/i, id: "israeli" },
  { match: /jack'?s wife freda/i, id: "israeli" },
  { match: /\bsoom soom\b/i, id: "israeli" },
  { match: /port sa'?id/i, id: "israeli" },
  // Egyptian-style (fava) falafel; Yelp only says "Falafel".
  { match: /\bzaad\b/i, id: "egyptian" },
  { match: /\bzankou\b/i, id: "armenian" },
];

/** Yelp labels that name a region or a shared dish, not an ethnic group. */
const BROAD_REGIONAL =
  /\bmiddle.?eastern\b|\bmediterranean\b|\barabic\b|\barab\b|\bfalafel\b|\bshawarma\b|\bknafeh\b|\bkanafeh\b|\bkunafa\b/i;

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

function haystackFromBusiness(business: YelpBusiness): string {
  const parts = [
    business.name,
    ...(business.categories ?? []).flatMap((c) => [c.alias, c.title]),
  ];
  return fold(parts.filter(Boolean).join(" "));
}

/**
 * True when the text only describes a region or a shared dish
 * (Middle Eastern, Mediterranean, shawarma) and no specific ethnicity.
 */
export function isBroadRegionalText(text: string): boolean {
  const folded = fold(text);
  return ethnicitiesFromText(folded).length === 0 && BROAD_REGIONAL.test(folded);
}

/** Restaurant text names a region or shared dish and no specific ethnic group. */
export function isBroadRegionalBusiness(business: YelpBusiness): boolean {
  const text = haystackFromBusiness(business);
  return ethnicitiesFromText(text).length === 0 && BROAD_REGIONAL.test(text);
}

/**
 * Pizza and pasta are Italian when the place is a pizza or pasta restaurant.
 * A bar, truck, or grill that also sells pizza is not Italian just because
 * pizza is on the menu.
 */
function italianFromPizzaPlace(text: string): boolean {
  if (!/\bpizzerias?\b|\bpizza\b|\bpasta shops?\b|\bpasta\b/i.test(text)) {
    return false;
  }
  if (/\bpizzerias?\b|\bpizza bar\b/i.test(text)) return true;
  const pizzaMentions = text.match(/\bpizza\b|\bpasta\b/gi)?.length ?? 0;
  // Pizza on a bar, truck, or grill menu is not enough to call the place Italian.
  if (
    /\b(bars?|cocktail|wine bars?|brewer(?:y|ies)|food trucks?|burgers?|breakfast|brunch|tacos?|steakhouses?)\b/i.test(
      text,
    )
  ) {
    return pizzaMentions >= 2;
  }
  return true;
}

function firstMatchIndex(text: string, match: RegExp): number {
  const found = text.match(match);
  return found?.index ?? -1;
}

/** Cultures in the order they appear in the text, earliest first. */
function culturesInAppearanceOrder(text: string, pizzaContext = text): string[] {
  const hits: { id: string; index: number; order: number }[] = [];
  CATEGORY_ETHNICITY_RULES.forEach((rule, order) => {
    const index = firstMatchIndex(text, rule.match);
    if (index < 0) return;
    hits.push({ id: rule.id, index, order });
  });

  if (
    italianFromPizzaPlace(pizzaContext) &&
    /\bpizzerias?\b|\bpizza\b|\bpasta shops?\b|\bpasta\b/i.test(text)
  ) {
    const pizza = text.match(/\bpizzerias?\b|\bpizza\b|\bpasta shops?\b|\bpasta\b/i);
    if (pizza?.index != null) {
      hits.push({ id: "italian", index: pizza.index, order: CATEGORY_ETHNICITY_RULES.length });
    }
  }

  hits.sort((a, b) => a.index - b.index || a.order - b.order);
  const ids: string[] = [];
  for (const hit of hits) {
    if (ids.includes(hit.id)) continue;
    ids.push(hit.id);
    if (ids.length >= 2) break;
  }
  return ids;
}

function appendCultures(ids: string[], extra: string[]): string[] {
  for (const id of extra) {
    if (ids.includes(id)) continue;
    ids.push(id);
    if (ids.length >= 2) break;
  }
  return ids;
}

/** Infer up to 2 ethnicity ids from free text (Yelp categories, POI category, name). */
export function ethnicitiesFromText(text: string): string[] {
  const folded = fold(text);
  for (const rule of NAME_ETHNICITY_OVERRIDES) {
    if (rule.match.test(folded)) return [rule.id];
  }
  return culturesInAppearanceOrder(folded);
}

/** Infer up to 2 ethnicity ids for a restaurant from Yelp categories / name. */
export function ethnicitiesFromYelp(business: YelpBusiness): string[] {
  const full = haystackFromBusiness(business);
  for (const rule of NAME_ETHNICITY_OVERRIDES) {
    if (rule.match.test(full)) return [rule.id];
  }

  const ids: string[] = [];
  // Yelp lists categories in its own order. Keep the first culture it names.
  for (const category of business.categories ?? []) {
    const piece = fold([category.title, category.alias].filter(Boolean).join(" "));
    if (!piece) continue;
    appendCultures(ids, culturesInAppearanceOrder(piece, full));
    if (ids.length >= 2) return ids;
  }

  if (ids.length < 2) {
    appendCultures(ids, culturesInAppearanceOrder(fold(business.name ?? ""), full));
  }
  return ids;
}

const KNOWN_ETHNICITY_IDS = new Set<string>([
  ...CATEGORY_ETHNICITY_RULES.map((rule) => rule.id),
  ...NAME_ETHNICITY_OVERRIDES.map((rule) => rule.id),
  "jordanian",
]);

/** Keep up to 2 known ethnicity ids from client or inferred input. */
export function knownEthnicities(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const id = raw.trim().toLowerCase();
    if (!KNOWN_ETHNICITY_IDS.has(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= 2) break;
  }
  return out;
}
