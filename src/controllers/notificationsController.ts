import type { Request, Response, NextFunction } from "express";

import {
  markNotificationRead,
  markNotificationsReadBefore,
} from "../lib/notifications";
import { DEFAULT_PUSH_PREFERENCE } from "../lib/notificationRules";
import { preferenceFor } from "../lib/push";
import {
  encodeCursor,
  parseBefore,
  parseCursor,
  parseListLimit,
} from "../lib/notificationRules";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";

function firstPhotoUrl(
  photoUrls: string[] | null | undefined,
  photoUrl: string | null | undefined,
): string | null {
  const fromList = photoUrls?.find((url) => url.trim().length > 0)?.trim();
  if (fromList) return fromList;
  const single = photoUrl?.trim();
  return single ? single : null;
}

/** Photo and author for a moment a notice can open. */
async function momentNotices(
  momentIds: string[],
): Promise<Record<string, { photoUrl: string | null; authorId: string }>> {
  const journalIds = [
    ...new Set(
      momentIds.filter(
        (id) =>
          id &&
          !id.startsWith("stamp-") &&
          !id.startsWith("recommend-") &&
          !id.startsWith("group-") &&
          !id.startsWith("shared-") &&
          !id.startsWith("try-"),
      ),
    ),
  ];
  const notices: Record<string, { photoUrl: string | null; authorId: string }> = {};
  if (journalIds.length === 0) return notices;

  const entries = await prisma.journalEntry.findMany({
    where: { id: { in: journalIds } },
    select: { id: true, userId: true, photoUrl: true, photoUrls: true },
  });
  for (const entry of entries) {
    notices[entry.id] = {
      photoUrl: firstPhotoUrl(entry.photoUrls, entry.photoUrl),
      authorId: entry.userId,
    };
  }
  return notices;
}

function routeId(req: Request): string | null {
  const id = req.params.id;
  if (!id || Array.isArray(id)) return null;
  return id;
}

/** GET /notifications */
export async function listNotificationsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const limit = parseListLimit(req.query.limit);
    if (limit == null) {
      res.status(400).json({ error: "Limit must be a whole number from 1 to 50" });
      return;
    }
    const cursor = parseCursor(req.query.cursor);
    if (cursor === "invalid") {
      res.status(400).json({ error: "Cursor is not valid" });
      return;
    }

    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: {
          userId,
          ...(cursor
            ? {
                OR: [
                  { latestAt: { lt: cursor.latestAt } },
                  { latestAt: cursor.latestAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ latestAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        include: {
          actor: {
            select: { id: true, displayName: true, avatarUrl: true },
          },
          collection: {
            select: { id: true, name: true },
          },
          gathering: {
            select: { id: true, title: true, status: true },
          },
          groupActors: {
            orderBy: { createdAt: "desc" },
            take: 2,
            include: {
              user: {
                select: { id: true, displayName: true, avatarUrl: true },
              },
            },
          },
        },
      }),
      prisma.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

    const page = rows.slice(0, limit);
    const nextCursor =
      rows.length > limit
        ? encodeCursor(page[page.length - 1]!.latestAt, page[page.length - 1]!.id)
        : null;

    const momentKinds = new Set(["like", "comment", "reply", "tag", "mention"]);
    const moments = await momentNotices(
      page
        .filter((row) => momentKinds.has(row.kind) && row.momentId)
        .map((row) => row.momentId as string),
    );

    const commentIds = page
      .map((row) => row.commentId)
      .filter((id): id is string => Boolean(id));
    const existingComments =
      commentIds.length === 0
        ? new Set<string>()
        : new Set(
            (
              await prisma.momentComment.findMany({
                where: { id: { in: commentIds } },
                select: { id: true },
              })
            ).map((row) => row.id),
          );

    res.json({
      unreadCount,
      nextCursor,
      notifications: page.map((row) => {
        const momentMissing =
          Boolean(row.momentId) &&
          momentKinds.has(row.kind) &&
          !moments[row.momentId as string];
        const commentMissing =
          Boolean(row.commentId) && !existingComments.has(row.commentId as string);
        const gatheringMissing =
          Boolean(row.gatheringId) && !row.gathering;
        const unavailable = momentMissing || gatheringMissing;
        const actors = row.groupActors.map((entry) => ({
          id: entry.user.id,
          displayName: entry.user.displayName,
          avatarUrl: entry.user.avatarUrl ?? null,
        }));
        return {
          id: row.id,
          kind: row.kind,
          createdAt: row.createdAt.toISOString(),
          latestAt: row.latestAt.toISOString(),
          readAt: row.readAt ? row.readAt.toISOString() : null,
          actorCount: row.actorCount,
          actors: actors.length > 0 ? actors : [
            {
              id: row.actor.id,
              displayName: row.actor.displayName,
              avatarUrl: row.actor.avatarUrl ?? null,
            },
          ],
          actor: {
            id: row.actor.id,
            displayName: row.actor.displayName,
            avatarUrl: row.actor.avatarUrl ?? null,
          },
          collection: row.collection
            ? { id: row.collection.id, name: row.collection.name }
            : null,
          momentId: row.momentId ?? null,
          commentId:
            row.kind === "comment" || row.kind === "reply"
              ? commentMissing
                ? null
                : (row.commentId ?? null)
              : null,
          momentAuthorId:
            row.momentId && momentKinds.has(row.kind)
              ? (moments[row.momentId]?.authorId ?? null)
              : null,
          momentPhotoUrl:
            row.momentId && momentKinds.has(row.kind)
              ? (moments[row.momentId]?.photoUrl ?? null)
              : null,
          gathering: row.gathering
            ? { id: row.gathering.id, title: row.gathering.title }
            : null,
          unavailable,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /notifications/unread */
export async function unreadNotificationsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const unreadCount = await prisma.notification.count({
      where: { userId, readAt: null },
    });
    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
}

/** POST /notifications/read  { before? } */
export async function markNotificationsReadHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const before = parseBefore(
      req.body && typeof req.body === "object"
        ? (req.body as { before?: unknown }).before
        : undefined,
    );
    if (before === "invalid") {
      res.status(400).json({ error: "before must be a timestamp" });
      return;
    }
    const unreadCount = await markNotificationsReadBefore(userId, before);
    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
}

/** POST /notifications/:id/read */
export async function markNotificationReadHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const id = routeId(req);
    if (!id) {
      res.status(400).json({ error: "Notification id is required" });
      return;
    }
    const existing = await prisma.notification.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!existing) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }
    const unreadCount = await markNotificationRead(userId, id);
    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
}

function boolField(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** GET /notifications/preferences */
export async function getNotificationPreferencesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    res.json(await preferenceFor(userId));
  } catch (err) {
    next(err);
  }
}

/** PATCH /notifications/preferences */
export async function updateNotificationPreferencesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const current = await preferenceFor(userId);
    const nextPrefs = {
      socialPush: boolField(body.socialPush) ?? current.socialPush,
      gatheringsPush: boolField(body.gatheringsPush) ?? current.gatheringsPush,
      likesPush: boolField(body.likesPush) ?? current.likesPush,
      followsPush: boolField(body.followsPush) ?? current.followsPush,
      rsvpPush: boolField(body.rsvpPush) ?? current.rsvpPush,
      collectionsPush:
        boolField(body.collectionsPush) ?? current.collectionsPush,
    };
    const saved = await prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...nextPrefs },
      update: nextPrefs,
    });
    res.json({
      socialPush: saved.socialPush,
      gatheringsPush: saved.gatheringsPush,
      likesPush: saved.likesPush,
      followsPush: saved.followsPush,
      rsvpPush: saved.rsvpPush,
      collectionsPush: saved.collectionsPush,
    });
  } catch (err) {
    next(err);
  }
}

/** POST /notifications/devices  { token, platform } */
export async function registerDeviceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const body =
      req.body && typeof req.body === "object"
        ? (req.body as { token?: unknown; platform?: unknown })
        : {};
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const platform =
      typeof body.platform === "string" ? body.platform.trim() : "";
    if (!token || token.length > 512) {
      res.status(400).json({ error: "Push token is required" });
      return;
    }
    if (platform !== "ios" && platform !== "android") {
      res.status(400).json({ error: "Choose ios or android" });
      return;
    }
    await prisma.deviceRegistration.upsert({
      where: { token },
      create: { userId, token, platform, lastSeenAt: new Date() },
      update: {
        userId,
        platform,
        lastSeenAt: new Date(),
        revokedAt: null,
      },
    });
    await prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...DEFAULT_PUSH_PREFERENCE },
      update: {},
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** POST /notifications/devices/revoke  { token } */
export async function revokeDeviceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const token =
      req.body && typeof req.body === "object"
        ? String((req.body as { token?: unknown }).token ?? "").trim()
        : "";
    if (!token) {
      res.status(400).json({ error: "Push token is required" });
      return;
    }
    await prisma.deviceRegistration.updateMany({
      where: { userId, token, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
