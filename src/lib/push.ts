import {
  DEFAULT_PUSH_PREFERENCE,
  isInvalidExpoPushError,
  likeCopy,
  notificationDeepLink,
  pushAllowedForKind,
  reminderCopy,
  type PushPreference,
} from "./notificationRules";
import { prisma } from "./prisma";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const MAX_ATTEMPTS = 5;

export async function preferenceFor(userId: string): Promise<PushPreference> {
  const row = await prisma.notificationPreference.findUnique({
    where: { userId },
  });
  if (!row) return DEFAULT_PUSH_PREFERENCE;
  return {
    socialPush: row.socialPush,
    gatheringsPush: row.gatheringsPush,
    likesPush: row.likesPush,
    followsPush: row.followsPush,
    rsvpPush: row.rsvpPush,
    collectionsPush: row.collectionsPush,
  };
}

function previewCopy(input: {
  kind: string;
  actorName: string;
  actorCount: number;
  gatheringTitle?: string | null;
}): string {
  const name = input.actorName.trim() || "Someone";
  const title = input.gatheringTitle?.trim() || "a gathering";
  if (input.kind === "like") return likeCopy([name], input.actorCount);
  if (input.kind === "comment") return `${name} commented on your moment.`;
  if (input.kind === "reply") return `${name} replied to your comment.`;
  if (input.kind === "mention") return `${name} mentioned you in a moment.`;
  if (input.kind === "tag") return `${name} shared a moment with you.`;
  if (input.kind === "follow") return `${name} followed you.`;
  if (input.kind === "gathering_invite") return `${name} invited you to ${title}.`;
  if (input.kind === "gathering_joined") return `${name} is going to ${title}.`;
  if (input.kind === "gathering_updated") return `${name} updated ${title}.`;
  if (input.kind === "gathering_canceled") return `${title} has been canceled.`;
  if (input.kind === "gathering_reminder") return reminderCopy(title, 60);
  if (input.kind === "contributor") return `${name} added you as a contributor.`;
  return `${name} sent you an update.`;
}

async function sendExpoPush(input: {
  token: string;
  title: string;
  body: string;
  data: Record<string, string>;
}): Promise<{ ok: boolean; invalid: boolean; error?: string }> {
  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: input.token,
        title: input.title,
        body: input.body,
        sound: "default",
        data: input.data,
      }),
    });
    const payload = (await response.json()) as {
      data?: { status?: string; details?: { error?: string } };
    };
    const status = payload.data?.status;
    const error = payload.data?.details?.error;
    if (status === "ok") return { ok: true, invalid: false };
    const invalid = isInvalidExpoPushError(error);
    return { ok: false, invalid, error: error ?? `http_${response.status}` };
  } catch (err) {
    return {
      ok: false,
      invalid: false,
      error: err instanceof Error ? err.message : "push_failed",
    };
  }
}

export async function deliverPushForNotification(
  notificationId: string,
): Promise<void> {
  const notice = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: {
      actor: { select: { displayName: true } },
      gathering: { select: { id: true, title: true, status: true } },
    },
  });
  if (!notice) return;

  const prefs = await preferenceFor(notice.userId);
  if (!pushAllowedForKind(notice.kind, prefs)) return;

  if (
    notice.gathering &&
    notice.kind !== "gathering_canceled" &&
    notice.gathering.status === "cancelled"
  ) {
    return;
  }

  const devices = await prisma.deviceRegistration.findMany({
    where: { userId: notice.userId, revokedAt: null },
  });
  if (devices.length === 0) return;

  const body = previewCopy({
    kind: notice.kind,
    actorName: notice.actor.displayName,
    actorCount: notice.actorCount,
    gatheringTitle: notice.gathering?.title,
  });
  const url = notificationDeepLink({
    kind: notice.kind,
    momentId: notice.momentId,
    commentId: notice.commentId,
    gatheringId: notice.gatheringId,
    collectionId: notice.collectionId,
    actorId: notice.actorId,
  });

  for (const device of devices) {
    const idempotencyKey = `${notice.id}:${device.id}:push`;
    const existing = await prisma.notificationDelivery.findUnique({
      where: { idempotencyKey },
    });
    if (existing?.status === "sent") continue;
    if ((existing?.attempts ?? 0) >= MAX_ATTEMPTS) continue;

    const delivery = existing
      ? await prisma.notificationDelivery.update({
          where: { id: existing.id },
          data: { attempts: { increment: 1 }, status: "pending" },
        })
      : await prisma.notificationDelivery.create({
          data: {
            notificationId: notice.id,
            userId: notice.userId,
            deviceId: device.id,
            idempotencyKey,
            attempts: 1,
          },
        });

    const result = await sendExpoPush({
      token: device.token,
      title: "Hanchi",
      body,
      data: {
        notificationId: notice.id,
        kind: notice.kind,
        url,
      },
    });

    if (result.invalid) {
      await prisma.deviceRegistration.update({
        where: { id: device.id },
        data: { revokedAt: new Date() },
      });
    }

    await prisma.notificationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: result.ok ? "sent" : "failed",
        lastError: result.ok ? null : (result.error ?? "push_failed"),
      },
    });
  }
}

export async function retryFailedPushDeliveries(): Promise<number> {
  const failed = await prisma.notificationDelivery.findMany({
    where: { status: "failed", attempts: { lt: MAX_ATTEMPTS } },
    take: 50,
    orderBy: { updatedAt: "asc" },
  });
  for (const row of failed) {
    await deliverPushForNotification(row.notificationId);
  }
  return failed.length;
}
