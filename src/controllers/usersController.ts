import type { Request, Response, NextFunction } from "express";
import { createNotification } from "../lib/notifications";
import { listMyRecommendations } from "../lib/placeRecommends";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import {
  normalizeCultures,
  normalizeIntents,
} from "../lib/userPrefs";
import {
  deleteMediaPublicUrl,
  resolveApprovedMedia,
} from "./mediaController";

const DISPLAY_NAME_MAX = 40;
const BIO_MAX = 280;

function mapUser(user: {
  id: string;
  email: string;
  displayName: string;
  bio?: string | null;
  avatarUrl: string | null;
  intents: string[];
  cultures: string[];
}) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    bio: user.bio ?? "",
    avatarUrl: user.avatarUrl ?? null,
    intents: user.intents ?? [],
    cultures: user.cultures ?? [],
  };
}

function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name || name.length > DISPLAY_NAME_MAX) return null;
  return name;
}

function normalizeBio(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const bio = raw.trim();
  if (bio.length > BIO_MAX) return null;
  return bio;
}

function routeParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function followCounts(userId: string): Promise<{
  followerCount: number;
  followingCount: number;
}> {
  return Promise.all([
    prisma.userFollow.count({ where: { followingId: userId } }),
    prisma.userFollow.count({ where: { followerId: userId } }),
  ]).then(([followerCount, followingCount]) => ({
    followerCount,
    followingCount,
  }));
}

/** GET /users/me/following — ids of people this account follows. */
export async function listMyFollowingHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const rows = await prisma.userFollow.findMany({
      where: { followerId: userId },
      select: { followingId: true },
    });
    res.json(rows.map((row) => row.followingId));
  } catch (err) {
    next(err);
  }
}

/** GET /users/me/recommends — places this person recommended. */
export async function listMyRecommendsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const places = await listMyRecommendations(userId);
    res.json(places);
  } catch (err) {
    next(err);
  }
}

/** GET /users/:id/recommends — places this person recommended. */
export async function listUserRecommendsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "User id is required" });
      return;
    }
    const places = await listMyRecommendations(id);
    res.json(places);
  } catch (err) {
    next(err);
  }
}

/** GET /users/me */
export async function getMeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const counts = await followCounts(userId);
    res.json({ ...mapUser(user), ...counts });
  } catch (err) {
    next(err);
  }
}

/** PATCH /users/me — body: { displayName?, bio?, intents?, cultures?, avatarMediaId? } */
export async function updateMeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const data: {
      displayName?: string;
      bio?: string;
      intents?: string[];
      cultures?: string[];
      avatarUrl?: string | null;
    } = {};
    let previousAvatar: string | null | undefined;

    if ("displayName" in (req.body ?? {})) {
      const displayName = normalizeDisplayName(req.body.displayName);
      if (displayName === null) {
        res.status(400).json({
          error: "displayName must be 1–40 characters",
        });
        return;
      }
      data.displayName = displayName;
    }

    if ("bio" in (req.body ?? {})) {
      const bio = normalizeBio(req.body.bio);
      if (bio === null) {
        res.status(400).json({
          error: "bio must be text up to 280 characters",
        });
        return;
      }
      data.bio = bio;
    }

    if ("intents" in (req.body ?? {})) {
      const intents = normalizeIntents(req.body.intents);
      if (intents === null) {
        res.status(400).json({
          error:
            "intents must be an array of explore, home, learn, and/or bite",
        });
        return;
      }
      data.intents = intents;
    } else if ("intent" in (req.body ?? {})) {
      // Legacy single-intent clients
      const intent = req.body.intent;
      if (intent === null) {
        data.intents = [];
      } else {
        const intents = normalizeIntents([intent]);
        if (intents === null) {
          res.status(400).json({
            error:
              "intent must be one of: explore, home, learn, bite",
          });
          return;
        }
        data.intents = intents;
      }
    }

    if ("cultures" in (req.body ?? {})) {
      const cultures = normalizeCultures(req.body.cultures);
      if (cultures === null) {
        res.status(400).json({
          error:
            "cultures must be an array of 0–2 ISO country codes",
        });
        return;
      }
      data.cultures = cultures;
    }

    if ("avatarMediaId" in (req.body ?? {})) {
      const mediaId =
        typeof req.body.avatarMediaId === "string"
          ? req.body.avatarMediaId.trim()
          : "";
      if (!mediaId) {
        previousAvatar = existing.avatarUrl;
        data.avatarUrl = null;
      } else {
        const media = await resolveApprovedMedia(userId, mediaId, "avatar");
        if (!media) {
          res.status(400).json({
            error: "Photo is missing or not approved. Upload again.",
            code: "invalid_media",
          });
          return;
        }
        previousAvatar = existing.avatarUrl;
        data.avatarUrl = media.publicUrl;
      }
    }

    if (Object.keys(data).length === 0) {
      res.status(400).json({
        error: "Provide displayName, bio, intents, cultures, and/or avatarMediaId",
      });
      return;
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data,
    });

    if (
      previousAvatar &&
      previousAvatar !== user.avatarUrl
    ) {
      void deleteMediaPublicUrl(previousAvatar);
    }

    const counts = await followCounts(user.id);
    res.json({ ...mapUser(user), ...counts });
  } catch (err) {
    next(err);
  }
}

/** GET /users/search?q= — people to invite as collection contributors. */
export async function searchUsersHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = (req as AuthenticatedRequest).userId;
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 40) : "";
    const select = {
      id: true,
      displayName: true,
      avatarUrl: true,
      cultures: true,
    } as const;

    if (!q) {
      const follows = await prisma.userFollow.findMany({
        where: { followerId: viewerId },
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { following: { select } },
      });
      res.json(
        follows.map((row) => ({
          id: row.following.id,
          displayName: row.following.displayName,
          avatarUrl: row.following.avatarUrl ?? null,
          cultures: row.following.cultures ?? [],
        })),
      );
      return;
    }

    const people = await prisma.user.findMany({
      where: {
        id: { not: viewerId },
        displayName: { contains: q, mode: "insensitive" },
      },
      orderBy: { displayName: "asc" },
      take: 20,
      select,
    });
    res.json(
      people.map((person) => ({
        id: person.id,
        displayName: person.displayName,
        avatarUrl: person.avatarUrl ?? null,
        cultures: person.cultures ?? [],
      })),
    );
  } catch (err) {
    next(err);
  }
}

/** GET /users/:id — public profile for the follow button. */
export async function getUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = (req as AuthenticatedRequest).userId;
    const id = routeParam(req.params.id);
    if (!id || id === "me") {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        displayName: true,
        bio: true,
        avatarUrl: true,
        cultures: true,
      },
    });
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const [counts, follow] = await Promise.all([
      followCounts(id),
      prisma.userFollow.findUnique({
        where: {
          followerId_followingId: { followerId: viewerId, followingId: id },
        },
        select: { id: true },
      }),
    ]);
    res.json({
      id: user.id,
      displayName: user.displayName,
      bio: user.bio ?? "",
      avatarUrl: user.avatarUrl ?? null,
      cultures: user.cultures ?? [],
      ...counts,
      following: Boolean(follow),
    });
  } catch (err) {
    next(err);
  }
}

/** POST /users/:id/follow */
export async function followUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const followerId = (req as AuthenticatedRequest).userId;
    const followingId = routeParam(req.params.id);
    if (!followingId) {
      res.status(400).json({ error: "User id is required" });
      return;
    }
    if (followingId === followerId || followingId === "me") {
      res.status(400).json({ error: "Cannot follow yourself" });
      return;
    }
    const target = await prisma.user.findUnique({
      where: { id: followingId },
      select: { id: true },
    });
    if (!target) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const alreadyFollowing = await prisma.userFollow.findUnique({
      where: {
        followerId_followingId: { followerId, followingId },
      },
      select: { id: true },
    });
    await prisma.userFollow.upsert({
      where: {
        followerId_followingId: { followerId, followingId },
      },
      create: { followerId, followingId },
      update: {},
    });
    if (!alreadyFollowing) {
      await createNotification({
        userId: followingId,
        actorId: followerId,
        kind: "follow",
      });
    }
    const counts = await followCounts(followingId);
    res.status(201).json({ following: true, userId: followingId, ...counts });
  } catch (err) {
    next(err);
  }
}

/** DELETE /users/:id/follow */
export async function unfollowUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const followerId = (req as AuthenticatedRequest).userId;
    const followingId = routeParam(req.params.id);
    if (!followingId || followingId === "me") {
      res.status(400).json({ error: "User id is required" });
      return;
    }
    await prisma.userFollow.deleteMany({
      where: { followerId, followingId },
    });
    await prisma.notification.deleteMany({
      where: { userId: followingId, actorId: followerId, kind: "follow" },
    });
    const counts = await followCounts(followingId);
    res.json({ following: false, userId: followingId, ...counts });
  } catch (err) {
    next(err);
  }
}
