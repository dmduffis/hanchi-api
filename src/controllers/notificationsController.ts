import type { Request, Response, NextFunction } from "express";

import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";

const LIST_LIMIT = 100;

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
        },
      }),
      prisma.notification.count({
        where: { userId, readAt: null },
      }),
    ]);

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
