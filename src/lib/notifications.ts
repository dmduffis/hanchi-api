import { prisma } from "./prisma";

/**
 * Record an in-app notification. `kind` stays a string so later events
 * (added as a contributor, and others) can be stored without a schema change.
 */
export async function createNotification(input: {
  userId: string;
  actorId: string;
  kind: string;
  collectionId?: string | null;
  momentId?: string | null;
  commentId?: string | null;
  gatheringId?: string | null;
}): Promise<void> {
  if (!input.userId || !input.actorId || input.userId === input.actorId) return;
  await prisma.notification.create({
    data: {
      userId: input.userId,
      actorId: input.actorId,
      kind: input.kind,
      collectionId: input.collectionId ?? null,
      momentId: input.momentId ?? null,
      commentId: input.commentId ?? null,
      gatheringId: input.gatheringId ?? null,
    },
  });
}
