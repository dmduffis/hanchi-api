import type { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import type { CreateJournalBody } from "../types";
import { searchJournalIds } from "../lib/hybridSearch";
import { indexJournalLexical, flushSearchEmbeddings } from "../lib/searchIndex";
import { resolveApprovedMedia } from "./mediaController";
import { deleteMomentLikes } from "../lib/momentLikes";
import { createNotification } from "../lib/notifications";
import {
  replaceJournalDishes,
  resolveJournalDishIds,
} from "./dishesController";

const MAX_MOMENT_PHOTOS = 6;
const MAX_MOMENT_TAGS = 10;

const journalInclude = {
  community: { select: { id: true, name: true } },
  poi: {
    select: {
      id: true,
      name: true,
      communityId: true,
      category: true,
      ethnicities: true,
    },
  },
  user: {
    select: {
      id: true,
      displayName: true,
      cultures: true,
      avatarUrl: true,
    },
  },
  tags: {
    orderBy: { position: "asc" as const },
    select: {
      position: true,
      user: {
        select: {
          id: true,
          displayName: true,
          cultures: true,
          avatarUrl: true,
        },
      },
    },
  },
  dishes: {
    orderBy: { position: "asc" as const },
    select: {
      position: true,
      dish: { select: { id: true, name: true, poiId: true } },
    },
  },
} as const;

type JournalWithPlace = {
  id: string;
  userId: string;
  communityId: string | null;
  poiId: string | null;
  note: string;
  photoUrl: string | null;
  photoUrls: string[];
  createdAt: Date;
  community: { id: string; name: string } | null;
  poi: {
    id: string;
    name: string;
    communityId: string | null;
    category: string;
    ethnicities: string[];
  } | null;
  user: {
    id: string;
    displayName: string;
    cultures: string[];
    avatarUrl: string | null;
  };
  tags: {
    position: number;
    user: {
      id: string;
      displayName: string;
      cultures: string[];
      avatarUrl: string | null;
    };
  }[];
  dishes: {
    position: number;
    dish: { id: string; name: string; poiId: string };
  }[];
};

function mapJournalEntry(entry: JournalWithPlace) {
  const photoUrls =
    entry.photoUrls?.length > 0
      ? entry.photoUrls
      : entry.photoUrl
        ? [entry.photoUrl]
        : [];
  return {
    id: entry.id,
    userId: entry.userId,
    communityId: entry.communityId,
    poiId: entry.poiId,
    note: entry.note,
    photoUrl: photoUrls[0] ?? null,
    photoUrls,
    createdAt: entry.createdAt.toISOString(),
    communityName: entry.community?.name ?? null,
    poiName: entry.poi?.name ?? null,
    author: {
      id: entry.user.id,
      displayName: entry.user.displayName,
      cultures: entry.user.cultures ?? [],
      avatarUrl: entry.user.avatarUrl ?? null,
    },
    poi: entry.poi
      ? {
          id: entry.poi.id,
          name: entry.poi.name,
          communityId: entry.poi.communityId,
          category: entry.poi.category,
          ethnicities: entry.poi.ethnicities ?? [],
        }
      : null,
    tagged: (entry.tags ?? []).map((tag) => ({
      id: tag.user.id,
      displayName: tag.user.displayName,
      cultures: tag.user.cultures ?? [],
      avatarUrl: tag.user.avatarUrl ?? null,
    })),
    dishes: (entry.dishes ?? []).map((link) => ({
      id: link.dish.id,
      name: link.dish.name,
      poiId: link.dish.poiId,
    })),
  };
}

type PlacePoint = { latitude: number; longitude: number };

function finitePoint(
  latitude: number | string | null,
  longitude: number | string | null,
): PlacePoint | null {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { latitude: lat, longitude: lng };
}

/** Restaurant pin when the post has one, otherwise the neighborhood center. */
async function coordinatesByPlace(entries: JournalWithPlace[]): Promise<{
  pois: Map<string, PlacePoint>;
  communities: Map<string, PlacePoint>;
}> {
  const poiIds = [
    ...new Set(entries.map((entry) => entry.poiId).filter((id) => id != null)),
  ];
  const communityIds = [
    ...new Set(
      entries.map((entry) => entry.communityId).filter((id) => id != null),
    ),
  ];
  const pois = new Map<string, PlacePoint>();
  const communities = new Map<string, PlacePoint>();

  if (poiIds.length > 0) {
    const rows = await prisma.$queryRaw<
      { id: string; latitude: number | null; longitude: number | null }[]
    >`
      SELECT id,
        ST_Y(location)::float8 AS latitude,
        ST_X(location)::float8 AS longitude
      FROM "Poi"
      WHERE id IN (${Prisma.join(poiIds)})
        AND location IS NOT NULL
    `;
    for (const row of rows) {
      const point = finitePoint(row.latitude, row.longitude);
      if (point) pois.set(row.id, point);
    }
  }

  if (communityIds.length > 0) {
    const rows = await prisma.$queryRaw<
      { id: string; latitude: number | null; longitude: number | null }[]
    >`
      SELECT id,
        ST_Y(ST_Centroid(boundary))::float8 AS latitude,
        ST_X(ST_Centroid(boundary))::float8 AS longitude
      FROM "Community"
      WHERE id IN (${Prisma.join(communityIds)})
        AND boundary IS NOT NULL
    `;
    for (const row of rows) {
      const point = finitePoint(row.latitude, row.longitude);
      if (point) communities.set(row.id, point);
    }
  }

  return { pois, communities };
}

function pointForEntry(
  entry: JournalWithPlace,
  points: { pois: Map<string, PlacePoint>; communities: Map<string, PlacePoint> },
): PlacePoint | null {
  if (entry.poiId) {
    const restaurant = points.pois.get(entry.poiId);
    if (restaurant) return restaurant;
  }
  if (entry.communityId) return points.communities.get(entry.communityId) ?? null;
  return null;
}

async function journalResponses(entries: JournalWithPlace[]) {
  const points = await coordinatesByPlace(entries);
  return entries.map((entry) => {
    const point = pointForEntry(entry, points);
    return {
      ...mapJournalEntry(entry),
      latitude: point?.latitude ?? null,
      longitude: point?.longitude ?? null,
    };
  });
}

type TaggedIds =
  | { ok: true; ids: string[] }
  | { ok: false; status: number; error: string };

/** Friends the author follows, in the order sent. Self and duplicates drop out. */
async function resolveTaggedUserIds(
  authorId: string,
  raw: unknown,
): Promise<TaggedIds> {
  if (raw == null) return { ok: true, ids: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, status: 400, error: "taggedUserIds must be a list" };
  }

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || id === authorId || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  if (ids.length > MAX_MOMENT_TAGS) {
    return {
      ok: false,
      status: 400,
      error: `You can tag up to ${MAX_MOMENT_TAGS} people`,
    };
  }
  if (ids.length === 0) return { ok: true, ids: [] };

  const follows = await prisma.userFollow.findMany({
    where: { followerId: authorId, followingId: { in: ids } },
    select: { followingId: true },
  });
  const allowed = new Set(follows.map((row) => row.followingId));
  if (ids.some((id) => !allowed.has(id))) {
    return { ok: false, status: 400, error: "You can tag people you follow" };
  }
  return { ok: true, ids };
}

async function syncPersonNotices(
  actorId: string,
  momentId: string,
  kind: "tag" | "mention",
  previousIds: string[],
  nextIds: string[],
): Promise<void> {
  const previous = new Set(previousIds);
  const next = new Set(nextIds);
  const added = nextIds.filter((id) => !previous.has(id));
  const removed = previousIds.filter((id) => !next.has(id));
  await Promise.all([
    ...added.map((userId) =>
      createNotification({
        userId,
        actorId,
        kind,
        momentId,
      }),
    ),
    removed.length > 0
      ? prisma.notification.deleteMany({
          where: {
            kind,
            momentId,
            actorId,
            userId: { in: removed },
          },
        })
      : Promise.resolve(),
  ]);
}

const MENTION_TOKEN = /@\[([^\]|]+)\|([^\]|]*)\|([^\]|]*)\]/g;

function mentionIdsInNote(note: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of note.matchAll(MENTION_TOKEN)) {
    const id = match[1]?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_MOMENT_TAGS) break;
  }
  return ids;
}

async function followedMentionIds(
  authorId: string,
  ids: string[],
): Promise<string[]> {
  const unique = ids.filter((id) => id && id !== authorId);
  if (unique.length === 0) return [];
  const follows = await prisma.userFollow.findMany({
    where: { followerId: authorId, followingId: { in: unique } },
    select: { followingId: true },
  });
  const allowed = new Set(follows.map((row) => row.followingId));
  return unique.filter((id) => allowed.has(id));
}

/** Passport stamp when a moment is tied to a community (create or edit). */
async function stampCommunityVisit(userId: string, communityId: string) {
  await prisma.stamp.upsert({
    where: {
      userId_communityId: { userId, communityId },
    },
    create: { userId, communityId },
    update: {},
  });
}

export async function createJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body as CreateJournalBody;
    const note = body.note?.trim();
    if (!note) {
      res.status(400).json({ error: "note is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;
    let communityId = body.communityId ?? null;
    const poiId = body.poiId ?? null;

    const mediaIds: string[] = [];
    if (Array.isArray(body.mediaIds)) {
      for (const id of body.mediaIds) {
        if (typeof id === "string" && id.trim()) mediaIds.push(id.trim());
      }
    } else if (typeof body.mediaId === "string" && body.mediaId.trim()) {
      mediaIds.push(body.mediaId.trim());
    }

    if (mediaIds.length > MAX_MOMENT_PHOTOS) {
      res.status(400).json({
        error: `You can attach up to ${MAX_MOMENT_PHOTOS} photos`,
        code: "too_many_photos",
      });
      return;
    }

    const photoUrls: string[] = [];
    for (const mediaId of mediaIds) {
      const media = await resolveApprovedMedia(userId, mediaId, "moment");
      if (!media) {
        res.status(400).json({
          error: "Photo is missing or not approved. Upload again.",
          code: "invalid_media",
        });
        return;
      }
      photoUrls.push(media.publicUrl);
    }

    if (poiId) {
      const poi = await prisma.poi.findUnique({ where: { id: poiId } });
      if (!poi) {
        res.status(404).json({ error: "POI not found" });
        return;
      }
      // Restaurant check-in implies its community when present.
      if (!communityId && poi.communityId) {
        communityId = poi.communityId;
      }
    }

    if (communityId) {
      const community = await prisma.community.findUnique({
        where: { id: communityId },
      });
      if (!community) {
        res.status(404).json({ error: "Community not found" });
        return;
      }
    }

    const tagged = await resolveTaggedUserIds(userId, body.taggedUserIds);
    if (!tagged.ok) {
      res.status(tagged.status).json({ error: tagged.error });
      return;
    }

    const dishIds =
      body.dishIds == null
        ? { ok: true as const, ids: [] as string[] }
        : await resolveJournalDishIds(poiId, body.dishIds);
    if (!dishIds.ok) {
      res.status(dishIds.status).json({ error: dishIds.error });
      return;
    }

    const entry = await prisma.journalEntry.create({
      data: {
        userId,
        note,
        communityId,
        poiId,
        photoUrl: photoUrls[0] ?? null,
        photoUrls,
        ...(tagged.ids.length > 0
          ? {
              tags: {
                create: tagged.ids.map((taggedUserId, position) => ({
                  userId: taggedUserId,
                  position,
                })),
              },
            }
          : {}),
        ...(dishIds.ids.length > 0
          ? {
              dishes: {
                create: dishIds.ids.map((dishId, position) => ({
                  dishId,
                  position,
                })),
              },
            }
          : {}),
      },
      include: journalInclude,
    });

    if (dishIds.ids.length > 0) {
      await prisma.dish.updateMany({
        where: { id: { in: dishIds.ids } },
        data: { lastReportedAt: new Date() },
      });
    }

    if (communityId) {
      try {
        await stampCommunityVisit(userId, communityId);
      } catch (stampErr) {
        console.error("[journal] auto-stamp failed:", stampErr);
      }
    }

    try {
      await indexJournalLexical(entry.id);
      await flushSearchEmbeddings();
    } catch (indexErr) {
      console.error("[journal] search index failed:", indexErr);
    }

    if (tagged.ids.length > 0) {
      try {
        await syncPersonNotices(userId, entry.id, "tag", [], tagged.ids);
      } catch (noticeErr) {
        console.error("[journal] tag notify failed:", noticeErr);
      }
    }

    try {
      const mentioned = await followedMentionIds(userId, mentionIdsInNote(note));
      if (mentioned.length > 0) {
        await syncPersonNotices(userId, entry.id, "mention", [], mentioned);
      }
    } catch (noticeErr) {
      console.error("[journal] mention notify failed:", noticeErr);
    }

    const [created] = await journalResponses([entry]);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
}

export async function listUserJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    const authedId = (req as AuthenticatedRequest).userId;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "User id is required" });
      return;
    }
    if (!authedId) {
      res.status(401).json({ error: "Missing Authorization Bearer token" });
      return;
    }
    const entries = await prisma.journalEntry.findMany({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
      include: journalInclude,
    });

    res.json(await journalResponses(entries));
  } catch (err) {
    next(err);
  }
}

const FEED_DEFAULT = 60;
const FEED_MAX = 100;

function feedLimit(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n)) return FEED_DEFAULT;
  return Math.min(FEED_MAX, Math.max(1, Math.floor(n)));
}

const PLACE_JOURNAL_DEFAULT = 50;
const PLACE_JOURNAL_MAX = 50;

function placeJournalLimit(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n)) return PLACE_JOURNAL_DEFAULT;
  return Math.min(PLACE_JOURNAL_MAX, Math.max(1, Math.floor(n)));
}

/** GET /pois/:id/journal — moments tagged with this restaurant, newest first. */
export async function listPoiJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "POI id is required" });
      return;
    }
    const poi = await prisma.poi.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!poi) {
      res.status(404).json({ error: "POI not found" });
      return;
    }
    const entries = await prisma.journalEntry.findMany({
      where: { poiId: id },
      orderBy: { createdAt: "desc" },
      take: placeJournalLimit(req.query.limit),
      include: journalInclude,
    });
    res.json(await journalResponses(entries));
  } catch (err) {
    next(err);
  }
}

/** GET /communities/:id/journal — restaurant-tagged moments for this community. */
export async function listCommunityJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Community id is required" });
      return;
    }
    const community = await prisma.community.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!community) {
      res.status(404).json({ error: "Community not found" });
      return;
    }
    const entries = await prisma.journalEntry.findMany({
      where: {
        poiId: { not: null },
        poi: { communityId: id },
      },
      orderBy: { createdAt: "desc" },
      take: placeJournalLimit(req.query.limit),
      include: journalInclude,
    });
    res.json(await journalResponses(entries));
  } catch (err) {
    next(err);
  }
}

/** GET /journal — recent posts, or a full-table search when `q` is set. */
export async function listJournalFeedHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const limit = feedLimit(req.query.limit);
    if (q.length >= 2) {
      const ranked = await searchJournalIds(q, limit);
      if (ranked.length === 0) {
        res.json([]);
        return;
      }
      const scoreById = new Map(ranked.map((row) => [row.id, row.score]));
      const entries = await prisma.journalEntry.findMany({
        where: { id: { in: ranked.map((row) => row.id) } },
        include: journalInclude,
      });
      const order = new Map(ranked.map((row, index) => [row.id, index]));
      entries.sort(
        (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
      );
      const mapped = await journalResponses(entries);
      res.json(
        mapped.map((entry) => ({
          ...entry,
          searchScore: scoreById.get(entry.id) ?? 0,
        })),
      );
      return;
    }

    const entries = await prisma.journalEntry.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      include: journalInclude,
    });
    res.json(await journalResponses(entries));
  } catch (err) {
    next(err);
  }
}

/** DELETE /journal/:id — owner only. */
export async function deleteJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id?.trim()) {
      res.status(400).json({ error: "id is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;
    const existing = await prisma.journalEntry.findUnique({
      where: { id },
      select: { id: true, userId: true, photoUrls: true, photoUrl: true },
    });

    if (!existing) {
      res.status(404).json({ error: "Moment not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    await prisma.journalEntry.delete({ where: { id } });
    await Promise.all([
      deleteMomentLikes(id),
      prisma.notification.deleteMany({
        where: { kind: { in: ["tag", "mention", "comment", "reply"] }, momentId: id },
      }),
    ]).catch((likeErr) => {
      console.error("[journal] like cleanup failed:", likeErr);
    });
    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
}

/** PATCH /journal/:id — owner only; note, place, and tagged friends. Photos unchanged. */
export async function updateJournalHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id?.trim()) {
      res.status(400).json({ error: "id is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;
    const existing = await prisma.journalEntry.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: "Moment not found" });
      return;
    }
    if (existing.userId !== userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const body = req.body as {
      note?: string;
      communityId?: string | null;
      poiId?: string | null;
      taggedUserIds?: unknown;
      dishIds?: unknown;
    };

    const data: {
      note?: string;
      communityId?: string | null;
      poiId?: string | null;
    } = {};

    if (typeof body.note === "string") {
      const note = body.note.trim();
      if (!note) {
        res.status(400).json({ error: "note is required" });
        return;
      }
      data.note = note;
    }

    if ("communityId" in body) {
      const communityId = body.communityId ?? null;
      if (communityId) {
        const community = await prisma.community.findUnique({
          where: { id: communityId },
        });
        if (!community) {
          res.status(404).json({ error: "Community not found" });
          return;
        }
      }
      data.communityId = communityId;
    }

    if ("poiId" in body) {
      const poiId = body.poiId ?? null;
      if (poiId) {
        const poi = await prisma.poi.findUnique({ where: { id: poiId } });
        if (!poi) {
          res.status(404).json({ error: "POI not found" });
          return;
        }
        if (!("communityId" in body) && poi.communityId && !data.communityId) {
          data.communityId = poi.communityId;
        }
      }
      data.poiId = poiId;
    }

    const replaceTags = "taggedUserIds" in body;
    let nextTagIds: string[] = [];
    if (replaceTags) {
      const tagged = await resolveTaggedUserIds(userId, body.taggedUserIds);
      if (!tagged.ok) {
        res.status(tagged.status).json({ error: tagged.error });
        return;
      }
      nextTagIds = tagged.ids;
    }

    const replaceDishes = "dishIds" in body;
    const nextPoiId = "poiId" in data ? data.poiId ?? null : existing.poiId;
    let nextDishIds: string[] = [];
    if (replaceDishes) {
      const resolved = await resolveJournalDishIds(nextPoiId, body.dishIds);
      if (!resolved.ok) {
        res.status(resolved.status).json({ error: resolved.error });
        return;
      }
      nextDishIds = resolved.ids;
    }

    if (Object.keys(data).length === 0 && !replaceTags && !replaceDishes) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    const previousTags = replaceTags
      ? await prisma.journalTag.findMany({
          where: { journalId: id },
          select: { userId: true },
        })
      : [];

    if (replaceTags) {
      await prisma.journalTag.deleteMany({ where: { journalId: id } });
      if (nextTagIds.length > 0) {
        await prisma.journalTag.createMany({
          data: nextTagIds.map((taggedUserId, position) => ({
            journalId: id,
            userId: taggedUserId,
            position,
          })),
        });
      }
    }

    if (Object.keys(data).length > 0) {
      await prisma.journalEntry.update({ where: { id }, data });
    }
    if (replaceDishes) {
      await replaceJournalDishes(id, nextDishIds);
    } else if ("poiId" in data && data.poiId !== existing.poiId) {
      await prisma.journalDish.deleteMany({
        where: {
          journalId: id,
          ...(data.poiId
            ? { dish: { poiId: { not: data.poiId } } }
            : {}),
        },
      });
    }

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id },
      include: journalInclude,
    });

    if (entry.communityId) {
      try {
        await stampCommunityVisit(userId, entry.communityId);
      } catch (stampErr) {
        console.error("[journal] auto-stamp failed:", stampErr);
      }
    }

    try {
      await indexJournalLexical(entry.id);
      await flushSearchEmbeddings();
    } catch (indexErr) {
      console.error("[journal] search index failed:", indexErr);
    }

    if (replaceTags) {
      try {
        await syncPersonNotices(
          userId,
          id,
          "tag",
          previousTags.map((tag) => tag.userId),
          nextTagIds,
        );
      } catch (noticeErr) {
        console.error("[journal] tag notify failed:", noticeErr);
      }
    }

    if (typeof data.note === "string") {
      try {
        const previousMentions = await followedMentionIds(
          userId,
          mentionIdsInNote(existing.note),
        );
        const nextMentions = await followedMentionIds(
          userId,
          mentionIdsInNote(data.note),
        );
        await syncPersonNotices(
          userId,
          id,
          "mention",
          previousMentions,
          nextMentions,
        );
      } catch (noticeErr) {
        console.error("[journal] mention notify failed:", noticeErr);
      }
    }

    const [updated] = await journalResponses([entry]);
    res.json(updated);
  } catch (err) {
    next(err);
  }
}
