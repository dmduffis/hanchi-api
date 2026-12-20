import { prisma } from "./prisma";
import {
  groupKeyFor,
  skipSelfNotice,
  type NotificationWrite,
} from "./notificationRules";
import { deliverPushForNotification } from "./push";

export type { NotificationWrite };

async function attachGroupActor(
  notificationId: string,
  actorId: string,
): Promise<void> {
  await prisma.notificationGroupActor.upsert({
    where: {
      notificationId_userId: { notificationId, userId: actorId },
    },
    create: { notificationId, userId: actorId },
    update: {},
  });
}

async function refreshActorCount(notificationId: string): Promise<number> {
  const actorCount = await prisma.notificationGroupActor.count({
    where: { notificationId },
  });
  await prisma.notification.update({
    where: { id: notificationId },
    data: { actorCount: Math.max(actorCount, 1) },
  });
  return actorCount;
}

async function findUnreadDuplicate(input: NotificationWrite) {
  return prisma.notification.findFirst({
    where: {
      userId: input.userId,
      actorId: input.actorId,
      kind: input.kind,
      readAt: null,
      collectionId: input.collectionId ?? null,
      momentId: input.momentId ?? null,
      commentId: input.commentId ?? null,
      gatheringId: input.gatheringId ?? null,
    },
    select: { id: true },
  });
}

async function findUnreadGroup(userId: string, groupKey: string) {
  return prisma.notification.findFirst({
    where: { userId, groupKey, readAt: null },
    select: { id: true },
  });
}

/**
 * Record an in-app notification. Grouped kinds update an unread row.
 * Duplicate unread events do not create a second row.
 */
export async function createNotification(
  input: NotificationWrite,
): Promise<string | null> {
  if (skipSelfNotice(input.userId, input.actorId, input.allowSelf)) return null;

  const groupKey = groupKeyFor(input);
  const now = new Date();

  if (groupKey) {
    const existing = await findUnreadGroup(input.userId, groupKey);
    if (existing) {
      const already = await prisma.notificationGroupActor.findUnique({
        where: {
          notificationId_userId: {
            notificationId: existing.id,
            userId: input.actorId,
          },
        },
        select: { userId: true },
      });
      if (already) return existing.id;
      await attachGroupActor(existing.id, input.actorId);
      await prisma.notification.update({
        where: { id: existing.id },
        data: {
          actorId: input.actorId,
          latestAt: now,
        },
      });
      await refreshActorCount(existing.id);
      void deliverPushForNotification(existing.id).catch((err) => {
        console.error("[notifications] push failed:", err);
      });
      return existing.id;
    }
  } else if (input.kind !== "gathering_reminder") {
    const duplicate = await findUnreadDuplicate(input);
    if (duplicate) return duplicate.id;
  }

  const created = await prisma.notification.create({
    data: {
      userId: input.userId,
      actorId: input.actorId,
      kind: input.kind,
      collectionId: input.collectionId ?? null,
      momentId: input.momentId ?? null,
      commentId: input.commentId ?? null,
      gatheringId: input.gatheringId ?? null,
      actorCount: 1,
      latestAt: now,
      groupKey,
    },
    select: { id: true },
  });
  await attachGroupActor(created.id, input.actorId);
  void deliverPushForNotification(created.id).catch((err) => {
    console.error("[notifications] push failed:", err);
  });
  return created.id;
}

/** Drop one actor from like groups. Empty groups are removed. */
export async function retractLikeActor(
  actorId: string,
  momentId: string,
): Promise<void> {
  const rows = await prisma.notification.findMany({
    where: { kind: "like", momentId },
    select: { id: true, actorId: true },
  });
  for (const row of rows) {
    await prisma.notificationGroupActor.deleteMany({
      where: { notificationId: row.id, userId: actorId },
    });
    const remaining = await prisma.notificationGroupActor.findMany({
      where: { notificationId: row.id },
      orderBy: { createdAt: "desc" },
      select: { userId: true },
    });
    if (remaining.length === 0) {
      await prisma.notification.delete({ where: { id: row.id } });
      continue;
    }
    await prisma.notification.update({
      where: { id: row.id },
      data: {
        actorCount: remaining.length,
        actorId: remaining[0]?.userId ?? row.actorId,
      },
    });
  }
}

export async function markNotificationRead(
  userId: string,
  notificationId: string,
): Promise<number> {
  await prisma.notification.updateMany({
    where: { id: notificationId, userId, readAt: null },
    data: { readAt: new Date() },
  });
  return prisma.notification.count({
    where: { userId, readAt: null },
  });
}

export async function markNotificationsReadBefore(
  userId: string,
  before: Date | null,
): Promise<number> {
  await prisma.notification.updateMany({
    where: {
      userId,
      readAt: null,
      ...(before ? { latestAt: { lte: before } } : {}),
    },
    data: { readAt: new Date() },
  });
  return prisma.notification.count({
    where: { userId, readAt: null },
  });
}
