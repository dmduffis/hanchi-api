import type { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import type { CreateStampBody, DeleteStampBody } from "../types";
import { deleteMomentLikes } from "../lib/momentLikes";

export async function createStampHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body as CreateStampBody;
    const communityId = body.communityId?.trim();
    if (!communityId) {
      res.status(400).json({ error: "communityId is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;

    const community = await prisma.community.findUnique({
      where: { id: communityId },
    });
    if (!community) {
      res.status(404).json({ error: "Community not found" });
      return;
    }

    const stamp = await prisma.stamp.upsert({
      where: {
        userId_communityId: { userId, communityId },
      },
      create: { userId, communityId },
      update: {},
      include: {
        community: {
          select: {
            id: true,
            name: true,
            neighborhood: true,
            city: true,
            description: true,
            heroEmoji: true,
            imageUrl: true,
          },
        },
      },
    });

    res.status(201).json({
      id: stamp.id,
      userId: stamp.userId,
      communityId: stamp.communityId,
      earnedAt: stamp.earnedAt.toISOString(),
      community: stamp.community,
    });
  } catch (err) {
    next(err);
  }
}

/** DELETE body/query: communityId — removes passport stamp. */
export async function deleteStampHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = (req.body ?? {}) as DeleteStampBody;
    const communityId = String(
      body.communityId ?? req.query.communityId ?? "",
    ).trim();
    if (!communityId) {
      res.status(400).json({ error: "communityId is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;

    const existing = await prisma.stamp.findMany({
      where: { userId, communityId },
      select: { id: true },
    });
    await prisma.stamp.deleteMany({
      where: { userId, communityId },
    });
    await Promise.all(
      existing.map((stamp) =>
        deleteMomentLikes(`stamp-${stamp.id}`).catch((likeErr) => {
          console.error("[stamps] like cleanup failed:", likeErr);
        }),
      ),
    );

    res.json({ stamped: false, communityId, userId });
  } catch (err) {
    next(err);
  }
}

/** POST /stamps/toggle — stamp or unstamp a community. */
export async function toggleStampHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body as CreateStampBody;
    const communityId = body.communityId?.trim();
    if (!communityId) {
      res.status(400).json({ error: "communityId is required" });
      return;
    }

    const userId = (req as AuthenticatedRequest).userId;

    const existing = await prisma.stamp.findUnique({
      where: { userId_communityId: { userId, communityId } },
    });

    if (existing) {
      await prisma.stamp.delete({ where: { id: existing.id } });
      await deleteMomentLikes(`stamp-${existing.id}`).catch((likeErr) => {
        console.error("[stamps] like cleanup failed:", likeErr);
      });
      res.json({ stamped: false, communityId, userId });
      return;
    }

    const community = await prisma.community.findUnique({
      where: { id: communityId },
    });
    if (!community) {
      res.status(404).json({ error: "Community not found" });
      return;
    }

    const stamp = await prisma.stamp.create({
      data: { userId, communityId },
      include: {
        community: {
          select: {
            id: true,
            name: true,
            neighborhood: true,
            city: true,
            description: true,
            heroEmoji: true,
            imageUrl: true,
          },
        },
      },
    });

    res.status(201).json({
      stamped: true,
      id: stamp.id,
      userId: stamp.userId,
      communityId: stamp.communityId,
      earnedAt: stamp.earnedAt.toISOString(),
      community: stamp.community,
    });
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

function stampScore(q: string, parts: Array<string | null | undefined>): number {
  const needle = q.trim().toLowerCase();
  if (!needle) return 0;
  let score = 0;
  for (const part of parts) {
    const text = part?.toLowerCase() ?? "";
    if (!text) continue;
    if (text === needle) score += 3;
    else if (text.startsWith(needle)) score += 2;
    else if (text.includes(needle)) score += 1;
  }
  return score;
}

/** GET /stamps — recent stamps, or a full-table search when `q` is set. */
export async function listStampFeedHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const stamps = await prisma.stamp.findMany({
      where:
        q.length >= 2
          ? {
              OR: [
                { community: { name: { contains: q, mode: "insensitive" } } },
                { community: { neighborhood: { contains: q, mode: "insensitive" } } },
                { community: { city: { contains: q, mode: "insensitive" } } },
                { community: { description: { contains: q, mode: "insensitive" } } },
                { community: { searchText: { contains: q, mode: "insensitive" } } },
                { user: { displayName: { contains: q, mode: "insensitive" } } },
              ],
            }
          : undefined,
      orderBy: { earnedAt: "desc" },
      take: q.length >= 2 ? Math.max(feedLimit(req.query.limit), 50) : feedLimit(req.query.limit),
      include: {
        community: {
          select: {
            id: true,
            name: true,
            neighborhood: true,
            city: true,
            description: true,
            heroEmoji: true,
            imageUrl: true,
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
      },
    });

    const mapped = stamps.map((s) => ({
      id: s.id,
      userId: s.userId,
      communityId: s.communityId,
      earnedAt: s.earnedAt.toISOString(),
      community: s.community,
      author: {
        id: s.user.id,
        displayName: s.user.displayName,
        cultures: s.user.cultures ?? [],
        avatarUrl: s.user.avatarUrl ?? null,
      },
      searchScore: stampScore(q, [
        s.community.name,
        s.community.neighborhood,
        s.community.city,
        s.community.description,
        s.user.displayName,
      ]),
    }));
    if (q.length >= 2) {
      mapped.sort(
        (a, b) =>
          b.searchScore - a.searchScore ||
          new Date(b.earnedAt).getTime() - new Date(a.earnedAt).getTime(),
      );
    }
    res.json(mapped.slice(0, feedLimit(req.query.limit)));
  } catch (err) {
    next(err);
  }
}

export async function listUserStampsHandler(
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
    const stamps = await prisma.stamp.findMany({
      where: { userId: id },
      include: {
        community: {
          select: {
            id: true,
            name: true,
            neighborhood: true,
            city: true,
            description: true,
            heroEmoji: true,
            imageUrl: true,
          },
        },
      },
      orderBy: { earnedAt: "desc" },
    });

    res.json(
      stamps.map((s) => ({
        id: s.id,
        userId: s.userId,
        communityId: s.communityId,
        earnedAt: s.earnedAt.toISOString(),
        community: s.community,
      })),
    );
  } catch (err) {
    next(err);
  }
}
