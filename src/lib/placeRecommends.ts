import {
  outsideCultureCodes,
  sharesRestaurantCulture,
} from "./ethnicityCountries";
import { foodTagIdsMatchingQuery } from "./foodTags";
import { prisma } from "./prisma";
import { deleteMomentLikes } from "./momentLikes";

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
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  yelpId?: string | null;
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
  searchScore?: number;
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

function recommendScore(
  q: string,
  parts: Array<string | null | undefined>,
  tags: string[],
): number {
  const needle = q.trim().toLowerCase();
  if (!needle) return 0;
  let score = 0;
  for (const part of parts) {
    const text = part?.toLowerCase() ?? "";
    if (!text) continue;
    if (text === needle) score += 3;
    else if (text.includes(needle)) score += 1.2;
  }
  if (tags.some((tag) => tag.replaceAll("_", " ").includes(needle) || needle.includes(tag.replaceAll("_", " ")))) {
    score += 1.5;
  }
  return score;
}

/** Recent recommendations from everyone, newest first. `q` searches the full table. */
export async function listRecentRecommendations(
  limit = 60,
  q = "",
): Promise<FeedPlaceRecommendation[]> {
  const take = Math.min(100, Math.max(1, Math.floor(limit)));
  const needle = q.trim();
  const searching = needle.length >= 2;
  const queryTags = searching ? foodTagIdsMatchingQuery(needle) : [];
  const endorseWhere = searching
    ? {
        OR: [
          { poi: { name: { contains: needle, mode: "insensitive" as const } } },
          { poi: { searchText: { contains: needle, mode: "insensitive" as const } } },
          { poi: { category: { contains: needle, mode: "insensitive" as const } } },
          ...(queryTags.length
            ? [{ poi: { foodTags: { hasSome: queryTags } } }]
            : []),
          { user: { displayName: { contains: needle, mode: "insensitive" as const } } },
        ],
      }
    : undefined;
  const submissionWhere = searching
    ? {
        kind: "restaurant" as const,
        OR: [
          { name: { contains: needle, mode: "insensitive" as const } },
          { address: { contains: needle, mode: "insensitive" as const } },
          { user: { displayName: { contains: needle, mode: "insensitive" as const } } },
          ...(queryTags.length ? [{ ethnicities: { hasSome: queryTags } }] : []),
        ],
      }
    : { kind: "restaurant" as const };
  const [endorsements, submissions] = await Promise.all([
    prisma.placeRecommend.findMany({
      where: endorseWhere,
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
            category: true,
            communityId: true,
            ethnicities: true,
            foodTags: true,
            community: { select: { name: true } },
          },
        },
      },
    }),
    prisma.recommendation.findMany({
      where: submissionWhere,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        createdAt: true,
        name: true,
        ethnicities: true,
        poiId: true,
        address: true,
        latitude: true,
        longitude: true,
        yelpId: true,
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
    searchScore: recommendScore(
      needle,
      [row.poi.name, row.poi.category, row.poi.community?.name, row.user.displayName],
      row.poi.foodTags ?? [],
    ),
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
      address: row.address,
      latitude: row.latitude,
      longitude: row.longitude,
      yelpId: row.yelpId,
      author: mapFeedAuthor(row.user),
      searchScore: recommendScore(
        needle,
        [row.name, row.address, row.user.displayName],
        row.ethnicities ?? [],
      ),
    });
  }

  places.sort((a, b) => {
    if (searching) {
      const byScore = (b.searchScore ?? 0) - (a.searchScore ?? 0);
      if (byScore !== 0) return byScore;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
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
        address: true,
        latitude: true,
        longitude: true,
        yelpId: true,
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
      address: row.address,
      latitude: row.latitude,
      longitude: row.longitude,
      yelpId: row.yelpId,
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

  const existing = await prisma.placeRecommend.findUnique({
    where: { userId_poiId: { userId, poiId } },
    select: { id: true },
  });

  await prisma.$transaction([
    prisma.placeRecommend.deleteMany({ where: { userId, poiId } }),
    prisma.recommendation.deleteMany({
      where: { userId, poiId, kind: "restaurant" },
    }),
  ]);

  if (existing) {
    await deleteMomentLikes(`recommend-${existing.id}`).catch((likeErr) => {
      console.error("[recommends] like cleanup failed:", likeErr);
    });
  }

  return placeRecommendSummary(poiId, poi.ethnicities, userId);
}
