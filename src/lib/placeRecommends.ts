import { sharesRestaurantCulture } from "./ethnicityCountries";
import { prisma } from "./prisma";

const DAILY_LIMIT = 20;
const NAMES_PER_SIDE = 8;

export type RecommendPerson = {
  id: string;
  displayName: string;
  fromCulture: boolean;
};

export type PlaceRecommendSummary = {
  total: number;
  fromCulture: number;
  fromOutside: number;
  people: RecommendPerson[];
  mine: boolean;
};

const emptySummary = (): PlaceRecommendSummary => ({
  total: 0,
  fromCulture: 0,
  fromOutside: 0,
  people: [],
  mine: false,
});

export async function placeRecommendSummary(
  poiId: string,
  restaurantEthnicities: string[],
  viewerId?: string,
): Promise<PlaceRecommendSummary> {
  const rows = await prisma.placeRecommend.findMany({
    where: { poiId },
    orderBy: { createdAt: "desc" },
    select: {
      user: {
        select: { id: true, displayName: true, cultures: true },
      },
    },
  });
  if (rows.length === 0) return emptySummary();

  const fromCulture: RecommendPerson[] = [];
  const fromOutside: RecommendPerson[] = [];
  let mine = false;
  for (const row of rows) {
    const person: RecommendPerson = {
      id: row.user.id,
      displayName: row.user.displayName,
      fromCulture: sharesRestaurantCulture(
        row.user.cultures,
        restaurantEthnicities,
      ),
    };
    if (viewerId && person.id === viewerId) mine = true;
    if (person.fromCulture) fromCulture.push(person);
    else fromOutside.push(person);
  }

  return {
    total: rows.length,
    fromCulture: fromCulture.length,
    fromOutside: fromOutside.length,
    people: [
      ...fromCulture.slice(0, NAMES_PER_SIDE),
      ...fromOutside.slice(0, NAMES_PER_SIDE),
    ],
    mine,
  };
}

/** Records one recommendation. A repeat from the same person stays as the original. */
export async function recommendPlace(
  poiId: string,
  userId: string,
): Promise<PlaceRecommendSummary | { error: string; status: number }> {
  const poi = await prisma.poi.findUnique({
    where: { id: poiId },
    select: { id: true, ethnicities: true },
  });
  if (!poi) return { error: "That restaurant is no longer available.", status: 400 };

  const existing = await prisma.placeRecommend.findUnique({
    where: { userId_poiId: { userId, poiId } },
    select: { id: true },
  });
  if (!existing) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [reviews, endorsements] = await Promise.all([
      prisma.recommendation.count({
        where: { userId, createdAt: { gte: since } },
      }),
      prisma.placeRecommend.count({
        where: { userId, createdAt: { gte: since } },
      }),
    ]);
    if (reviews + endorsements >= DAILY_LIMIT) {
      return {
        error: "You've sent a lot of recommendations today. Try again tomorrow.",
        status: 429,
      };
    }
    await prisma.placeRecommend.create({
      data: { userId, poiId },
    });
  }

  return placeRecommendSummary(poiId, poi.ethnicities, userId);
}
