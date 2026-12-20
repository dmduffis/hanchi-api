import { createNotification } from "./notifications";
import {
  REMINDER_OFFSETS_MINUTES,
  reminderDisposition,
  reminderFireAt,
  shouldScheduleReminder,
} from "./notificationRules";
import { prisma } from "./prisma";

export async function cancelGatheringReminders(
  gatheringId: string,
  userId?: string,
): Promise<void> {
  await prisma.gatheringReminderJob.updateMany({
    where: {
      gatheringId,
      status: "pending",
      ...(userId ? { userId } : {}),
    },
    data: { status: "canceled" },
  });
}

export async function scheduleGatheringRemindersForUser(
  gatheringId: string,
  userId: string,
): Promise<void> {
  const gathering = await prisma.gathering.findUnique({
    where: { id: gatheringId },
    select: {
      id: true,
      startsAt: true,
      createdAt: true,
      status: true,
    },
  });
  if (!gathering || gathering.status !== "published") return;

  await cancelGatheringReminders(gatheringId, userId);

  const rows = REMINDER_OFFSETS_MINUTES.filter((offsetMinutes) =>
    shouldScheduleReminder({
      startsAt: gathering.startsAt,
      createdAt: gathering.createdAt,
      offsetMinutes,
    }),
  ).map((offsetMinutes) => ({
    gatheringId,
    userId,
    offsetMinutes,
    scheduleStartsAt: gathering.startsAt,
    fireAt: reminderFireAt(gathering.startsAt, offsetMinutes),
    status: "pending",
  }));

  if (rows.length === 0) return;
  await prisma.gatheringReminderJob.createMany({
    data: rows,
    skipDuplicates: true,
  });
}

export async function scheduleGatheringRemindersForAudience(
  gatheringId: string,
): Promise<void> {
  const gathering = await prisma.gathering.findUnique({
    where: { id: gatheringId },
    select: {
      hostId: true,
      participants: {
        where: { state: "going" },
        select: { userId: true },
      },
    },
  });
  if (!gathering) return;
  const userIds = new Set<string>([
    gathering.hostId,
    ...gathering.participants.map((row) => row.userId),
  ]);
  for (const userId of userIds) {
    await scheduleGatheringRemindersForUser(gatheringId, userId);
  }
}

export async function processDueGatheringReminders(
  now = new Date(),
): Promise<number> {
  const due = await prisma.gatheringReminderJob.findMany({
    where: { status: "pending", fireAt: { lte: now } },
    take: 100,
    include: {
      gathering: {
        select: {
          id: true,
          hostId: true,
          title: true,
          status: true,
          startsAt: true,
        },
      },
    },
  });

  let sent = 0;
  for (const job of due) {
    const gathering = job.gathering;
    const membership = await prisma.gatheringParticipant.findUnique({
      where: {
        gatheringId_userId: {
          gatheringId: gathering.id,
          userId: job.userId,
        },
      },
      select: { state: true },
    });
    const disposition = reminderDisposition({
      gatheringStatus: gathering.status,
      gatheringStartsAt: gathering.startsAt,
      scheduleStartsAt: job.scheduleStartsAt,
      now,
      isHost: gathering.hostId === job.userId,
      participationState: membership?.state ?? null,
    });
    if (disposition !== "send") {
      await prisma.gatheringReminderJob.update({
        where: { id: job.id },
        data: { status: disposition },
      });
      continue;
    }

    await createNotification({
      userId: job.userId,
      actorId: gathering.hostId,
      kind: "gathering_reminder",
      gatheringId: gathering.id,
      allowSelf: true,
    });
    await prisma.gatheringReminderJob.update({
      where: { id: job.id },
      data: { status: "sent", sentAt: now },
    });
    sent += 1;
  }
  return sent;
}
