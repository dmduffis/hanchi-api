import {
  outsideCultureCodes,
  sharesRestaurantCulture,
} from "./ethnicityCountries";
import { prisma } from "./prisma";

const DAILY_LIMIT = 20;
const NAMES_PER_SIDE = 8;
const OTHER_CULTURES_LIMIT = 5;

export type RecommendPerson = {
  id: string;
  displayName: string;
  fromCulture: boolean;
};

/** Recommendations from one home culture that is not the restaurant's. */
export type RecommendCultureCount = {
  countryCode: string;
  count: number;
};

export type PlaceRecommendSummary = {
  total: number;
  fromCulture: number;
  fromOutside: number;
  people: RecommendPerson[];
  /** Highest counts first. At most five, so the row stays a row. */
  others: RecommendCultureCount[];
  mine: boolean;
};

function topCultureCounts(
  counts: Map<string, number>,
  pinned: string[],
): RecommendCultureCount[] {
  const ranked = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const pin = new Set(pinned);
  const required = ranked.filter(([code]) => pin.has(code));
  const rest = ranked.filter(([code]) => !pin.has(code));
  const room = Math.max(OTHER_CULTURES_LIMIT - required.length, 0);
  return [...required, ...rest.slice(0, room)].map(([countryCode, count]) => ({
    countryCode,
    count,
  }));
}

export type MyPlaceRecommendation = {
  id: string;
  createdAt: string;
  name: string;
  poiId: string | null;
  communityId: string | null;
  communityName: string | null;
  ethnicities: string[];
};

export type FeedAuthor = {
  id: string;
  displayName: string;
  cultures: string[];
  avatarUrl: string | null;
};

export type FeedPlaceRecommendation = MyPlaceRecommendation & {
  userId: string;
  author: FeedAuthor;
};

const feedAuthorSelect = {
  id: true,
  displayName: true,
  cultures: true,
  avatarUrl: true,
} as const;

function mapFeedAuthor(user: {
  id: string;
  displayName: string;
  cultures: string[];
  avatarUrl: string | null;
}): FeedAuthor {
  return {
    id: user.id,
    displayName: user.displayName,
    cultures: user.cultures ?? [],
    avatarUrl: user.avatarUrl ?? null,
  };
}

/** Recent recommendations from everyone, newest first. */
export async function listRecentRecommendations(
  limit = 60,
): Promise<FeedPlaceRecommendation[]> {
  const take = Math.min(100, Math.max(1, Math.floor(limit)));
  const [endorsements, submissions] = await Promise.all([
    prisma.placeRecommend.findMany({
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        createdAt: true,
        user: { select: feedAuthorSelect },
        poi: {
          select: {
            id: true,
            name: true,
            communityId: true,
            ethnicities: true,
            community: { select: { name: true } },
          },
        },
      },
    }),
    prisma.recommendation.findMany({
      where: { kind: "restaurant" },
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        createdAt: true,
        name: true,
        ethnicities: true,
        poiId: true,
        user: { select: feedAuthorSelect },
      },
    }),
  ]);

  const endorsed = new Set(
    endorsements.map((row) => `${row.userId}:${row.poi.id}`),
  );
  const places: FeedPlaceRecommendation[] = endorsements.map((row) => ({
    id: row.id,
    userId: row.userId,
    createdAt: row.createdAt.toISOString(),
    name: row.poi.name,
    poiId: row.poi.id,
    communityId: row.poi.communityId,
    communityName: row.poi.community?.name ?? null,
    ethnicities: row.poi.ethnicities ?? [],
    author: mapFeedAuthor(row.user),
  }));

  for (const row of submissions) {
    if (row.poiId && endorsed.has(`${row.userId}:${row.poiId}`)) continue;
    places.push({
      id: row.id,
      userId: row.userId,
      createdAt: row.createdAt.toISOString(),
      name: row.name,
      poiId: row.poiId,
      communityId: null,
      communityName: null,
      ethnicities: row.ethnicities ?? [],
      author: mapFeedAuthor(row.user),
    });
  }

  places.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  return places.slice(0, take);
}

/** Places this person recommended, newest first. One row per place. */
export async function listMyRecommendations(
  userId: string,
): Promise<MyPlaceRecommendation[]> {
  const [endorsements, submissions] = await Promise.all([
    prisma.placeRecommend.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        poi: {
          select: {
            id: true,
            name: true,
            communityId: true,
            ethnicities: true,
            community: { select: { name: true } },
          },
        },
      },
    }),
    prisma.recommendation.findMany({
      where: { userId, kind: "restaurant" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        name: true,
        ethnicities: true,
        poiId: true,
      },
    }),
  ]);

  const endorsed = new Set(endorsements.map((row) => row.poi.id));
  const places: MyPlaceRecommendation[] = endorsements.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    name: row.poi.name,
    poiId: row.poi.id,
    communityId: row.poi.communityId,
    communityName: row.poi.community?.name ?? null,
    ethnicities: row.poi.ethnicities ?? [],
  }));

  for (const row of submissions) {
    if (row.poiId && endorsed.has(row.poiId)) continue;
    places.push({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      name: row.name,
      poiId: row.poiId,
      communityId: null,
      communityName: null,
      ethnicities: row.ethnicities ?? [],
    });
  }

  places.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  return places;
}

const emptySummary = (): PlaceRecommendSummary => ({
  total: 0,
  fromCulture: 0,
  fromOutside: 0,
  people: [],
  others: [],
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
  const outsideCounts = new Map<string, number>();
  let mine = false;
  let viewerOutside: string[] = [];
  for (const row of rows) {
    const cultures = row.user.cultures ?? [];
    const person: RecommendPerson = {
      id: row.user.id,
      displayName: row.user.displayName,
      fromCulture: sharesRestaurantCulture(cultures, restaurantEthnicities),
    };
    const outside = outsideCultureCodes(cultures, restaurantEthnicities);
    if (viewerId && person.id === viewerId) {
      mine = true;
      viewerOutside = outside;
    }
    if (person.fromCulture) fromCulture.push(person);
    else fromOutside.push(person);
    for (const code of outside) {
      outsideCounts.set(code, (outsideCounts.get(code) ?? 0) + 1);
    }
  }

  const others = topCultureCounts(outsideCounts, viewerOutside);

  return {
    total: rows.length,
    fromCulture: fromCulture.length,
    fromOutside: fromOutside.length,
    people: [
      ...fromCulture.slice(0, NAMES_PER_SIDE),
      ...fromOutside.slice(0, NAMES_PER_SIDE),
    ],
    others,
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

/** Drops this person's recommendation, including a review still waiting on that place. */
export async function unrecommendPlace(
  poiId: string,
  userId: string,
): Promise<PlaceRecommendSummary | { error: string; status: number }> {
  const poi = await prisma.poi.findUnique({
    where: { id: poiId },
    select: { id: true, ethnicities: true },
  });
  if (!poi) {
    return { error: "That restaurant is no longer available.", status: 400 };
  }

  await prisma.$transaction([
    prisma.placeRecommend.deleteMany({ where: { userId, poiId } }),
    prisma.recommendation.deleteMany({
      where: { userId, poiId, kind: "restaurant" },
    }),
  ]);

  return placeRecommendSummary(poiId, poi.ethnicities, userId);
}
