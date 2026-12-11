/** Restaurant culture ids → the ISO country codes people choose as home. */
const ETHNICITY_COUNTRY_CODES: Record<string, string> = {
  korean: "kr",
  japanese: "jp",
  chinese: "cn",
  taiwanese: "tw",
  filipino: "ph",
  vietnamese: "vn",
  thai: "th",
  indonesian: "id",
  malaysian: "my",
  indian: "in",
  pakistani: "pk",
  bangladeshi: "bd",
  nepali: "np",
  afghan: "af",
  mexican: "mx",
  colombian: "co",
  dominican: "do",
  ecuadorian: "ec",
  peruvian: "pe",
  venezuelan: "ve",
  cuban: "cu",
  puerto_rican: "pr",
  jamaican: "jm",
  haitian: "ht",
  guyanese: "gy",
  trinidadian: "tt",
  caribbean: "jm",
  senegalese: "sn",
  ghanaian: "gh",
  liberian: "lr",
  ethiopian: "et",
  nigerian: "ng",
  somali: "so",
  egyptian: "eg",
  lebanese: "lb",
  syrian: "sy",
  palestinian: "ps",
  yemeni: "ye",
  iraqi: "iq",
  moroccan: "ma",
  turkish: "tr",
  iranian: "ir",
  israeli: "il",
  middle_eastern: "lb",
  albanian: "al",
  greek: "gr",
  serbian: "rs",
  bosnian: "ba",
  croatian: "hr",
  romanian: "ro",
  italian: "it",
  polish: "pl",
  ukrainian: "ua",
  russian: "ru",
  german: "de",
  french: "fr",
  spanish: "es",
  brazilian: "br",
  portuguese: "pt",
  salvadoran: "sv",
  guatemalan: "gt",
  jordanian: "jo",
  british: "gb",
};

/** True when one of the person's home cultures matches the restaurant. */
export function sharesRestaurantCulture(
  userCultures: string[],
  restaurantEthnicities: string[],
): boolean {
  const codes = restaurantCountryCodes(restaurantEthnicities);
  if (codes.size === 0) return false;
  return homeCultureCodes(userCultures).some((code) => codes.has(code));
}

/** Home cultures as lowercase ISO codes, in profile order. */
export function homeCultureCodes(userCultures: string[]): string[] {
  const out: string[] = [];
  for (const raw of userCultures) {
    const code = cultureCountryCode(raw);
    if (!code || out.includes(code)) continue;
    out.push(code);
  }
  return out;
}

/** First home culture, kept as a lowercase ISO code. */
export function homeCultureCode(userCultures: string[]): string | null {
  return homeCultureCodes(userCultures)[0] ?? null;
}

/**
 * Cultures that should get their own circle.
 * A person who also shares the restaurant still keeps their other culture.
 */
export function outsideCultureCodes(
  userCultures: string[],
  restaurantEthnicities: string[],
): string[] {
  const restaurant = restaurantCountryCodes(restaurantEthnicities);
  return homeCultureCodes(userCultures).filter((code) => !restaurant.has(code));
}

function cultureCountryCode(raw: string): string | null {
  const slug = raw.trim().toLowerCase();
  if (!slug) return null;
  if (/^[a-z]{2}$/.test(slug)) return slug;
  return ETHNICITY_COUNTRY_CODES[slug] ?? null;
}

function restaurantCountryCodes(restaurantEthnicities: string[]): Set<string> {
  const codes = new Set<string>();
  for (const id of restaurantEthnicities) {
    const code = ETHNICITY_COUNTRY_CODES[id];
    if (code) codes.add(code);
  }
  return codes;
}
