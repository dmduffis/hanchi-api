/**
 * New Jersey enclaves named on Wikipedia's
 * "List of ethnic enclaves in North American cities".
 * Display names keep those Wikipedia titles.
 *
 * Historic Chinatown, Newark is listed under Historic and is not included:
 * the neighborhood is gone.
 */
export const NEW_JERSEY_COMMUNITIES = [
  {
    id: "bangladesh-boulevard-paterson-new-jersey",
    name: "Bangladesh Boulevard in Paterson",
    neighborhood: "Union Avenue, Paterson",
    city: "Paterson",
    description:
      "Bangladesh Boulevard — Paterson's name for the Union Avenue stretch between Crooks and Getty, with Bengali restaurants and markets in South Paterson.",
    heroEmoji: "🇧🇩",
    lat: 40.8964,
    lng: -74.1581,
    delta: 0.012,
  },
  {
    id: "india-square-jersey-city",
    name: "India Square in Jersey City",
    neighborhood: "Journal Square, Jersey City",
    city: "Jersey City",
    description:
      "India Square on Newark Avenue in Journal Square — Jersey City's Little India of chaat, sweets shops, and South Asian groceries.",
    heroEmoji: "🇮🇳",
    lat: 40.7356,
    lng: -74.0646,
    delta: 0.012,
  },
  {
    id: "little-india-middlesex-county",
    name: "Little India in Middlesex County",
    neighborhood: "Oak Tree Road, Edison / Iselin",
    city: "Middlesex County",
    description:
      "Little India along Oak Tree Road — the South Asian dining and shopping district through Edison and Iselin in Woodbridge Township.",
    heroEmoji: "🇮🇳",
    lat: 40.5739,
    lng: -74.3264,
    delta: 0.022,
  },
  {
    id: "koreatown-palisades-park",
    name: "Koreatown in Palisades Park",
    neighborhood: "Broad Avenue, Palisades Park",
    city: "Palisades Park",
    description:
      "Koreatown on Broad Avenue — Palisades Park's Korean barbecue, tofu houses, and bakeries, in a borough where Koreans are the majority.",
    heroEmoji: "🇰🇷",
    lat: 40.847,
    lng: -73.9971,
    delta: 0.012,
  },
  {
    id: "fort-lee-new-jersey",
    name: "Fort Lee in New Jersey",
    neighborhood: "Main Street, Fort Lee",
    city: "Fort Lee",
    description:
      "Fort Lee — the Korean enclave Wikipedia lists for Bergen County, with Japanese restaurants along the same Main Street downtown.",
    heroEmoji: "🇰🇷",
    lat: 40.8519,
    lng: -73.972,
    delta: 0.014,
  },
  {
    id: "little-portugal-newark-new-jersey",
    name: "Little Portugal in Newark",
    neighborhood: "Ironbound, Newark",
    city: "Newark",
    description:
      "Little Portugal in the Ironbound — Portuguese bakeries, grilled fish, and Iberian restaurants along Ferry Street east of Penn Station.",
    heroEmoji: "🇵🇹",
    lat: 40.733,
    lng: -74.1638,
    delta: 0.016,
  },
  {
    id: "little-palestine-south-paterson",
    name: "Little Palestine in South Paterson",
    neighborhood: "South Paterson, Paterson",
    city: "Paterson",
    description:
      "Little Palestine on Palestine Way — Main Street in South Paterson, with Palestinian grills and bakeries alongside Turkish and Arab kitchens.",
    heroEmoji: "🇵🇸",
    lat: 40.8928,
    lng: -74.1577,
    delta: 0.012,
  },
  {
    id: "lakewood-new-jersey",
    name: "Lakewood in New Jersey",
    neighborhood: "Lakewood, New Jersey",
    city: "Lakewood",
    description:
      "Lakewood — one of the largest Orthodox Jewish communities in the country, with kosher bakeries, pizza, and groceries around the township center.",
    heroEmoji: "",
    lat: 40.0941,
    lng: -74.2171,
    delta: 0.02,
  },
] as const;
