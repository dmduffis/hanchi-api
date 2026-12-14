import type { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import type { CreateJournalBody } from "../types";
import { searchJournalIds } from "../lib/hybridSearch";
import { indexJournalLexical, flushSearchEmbeddings } from "../lib/searchIndex";
import { resolveApprovedMedia } from "./mediaController";
import { deleteMomentLikes } from "../lib/momentLikes";

const MAX_MOMENT_PHOTOS = 6;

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
  };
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

    const entry = await prisma.journalEntry.create({
      data: {
        userId,
        note,
        communityId,
        poiId,
        photoUrl: photoUrls[0] ?? null,
        photoUrls,
      },
      include: journalInclude,
    });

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

    res.status(201).json(mapJournalEntry(entry));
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

    res.json(entries.map(mapJournalEntry));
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
    res.json(entries.map(mapJournalEntry));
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
    res.json(entries.map(mapJournalEntry));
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
      res.json(
        entries.map((entry) => ({
          ...mapJournalEntry(entry),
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
    res.json(entries.map(mapJournalEntry));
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
    await deleteMomentLikes(id).catch((likeErr) => {
      console.error("[journal] like cleanup failed:", likeErr);
    });
    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
}

/** PATCH /journal/:id — owner only; note / place. Photos unchanged. */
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

    if (Object.keys(data).length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }

    const entry = await prisma.journalEntry.update({
      where: { id },
      data,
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

    res.json(mapJournalEntry(entry));
  } catch (err) {
    next(err);
  }
}
