import type { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import type { CreateStampBody, DeleteStampBody } from "../types";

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

    await prisma.stamp.deleteMany({
      where: { userId, communityId },
    });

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

/** GET /stamps — recent stamps from everyone, newest first. */
export async function listStampFeedHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const stamps = await prisma.stamp.findMany({
      orderBy: { earnedAt: "desc" },
      take: feedLimit(req.query.limit),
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

    res.json(
      stamps.map((s) => ({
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
      })),
    );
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
