import type { Request, Response, NextFunction } from "express";

import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";

const LIST_LIMIT = 100;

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

/** GET /notifications */
export async function listNotificationsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: LIST_LIMIT,
        include: {
          actor: {
            select: { id: true, displayName: true, avatarUrl: true },
          },
          collection: {
            select: { id: true, name: true },
          },
          gathering: {
            select: { id: true, title: true },
          },
        },
      }),
      prisma.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

    const momentKinds = new Set(["like", "comment", "reply"]);
    const moments = await momentNotices(
      rows
        .filter((row) => momentKinds.has(row.kind) && row.momentId)
        .map((row) => row.momentId as string),
    );

    res.json({
      unreadCount,
      notifications: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        createdAt: row.createdAt.toISOString(),
        readAt: row.readAt ? row.readAt.toISOString() : null,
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
            ? (row.commentId ?? null)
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
      })),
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

/** POST /notifications/read */
export async function markNotificationsReadHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    await prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ unreadCount: 0 });
  } catch (err) {
    next(err);
  }
}
