import { prisma } from "./prisma";
import { createNotification } from "./notifications";

const MOMENT_ID_MAX = 500;
const STATUS_LIMIT = 200;

export type MomentLikeState = {
  liked: boolean;
  count: number;
};

export function normalizeMomentId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || id.length > MOMENT_ID_MAX) return null;
  return id;
}

export function normalizeMomentIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const id = normalizeMomentId(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= STATUS_LIMIT) break;
  }
  return ids;
}

async function likeCount(momentId: string): Promise<number> {
  return prisma.momentLike.count({ where: { momentId } });
}

async function stateFor(
  userId: string,
  momentId: string,
): Promise<MomentLikeState> {
  const [mine, count] = await Promise.all([
    prisma.momentLike.findUnique({
      where: { userId_momentId: { userId, momentId } },
      select: { id: true },
    }),
    likeCount(momentId),
  ]);
  return { liked: Boolean(mine), count };
}

/** Owner of the moment, when the id points at a stored row. */
async function resolveOwnerId(
  momentId: string,
  hintedOwnerId?: string | null,
): Promise<string | null> {
  if (momentId.startsWith("stamp-")) {
    const stamp = await prisma.stamp.findUnique({
      where: { id: momentId.slice("stamp-".length) },
      select: { userId: true },
    });
    return stamp?.userId ?? null;
  }

  if (momentId.startsWith("recommend-")) {
    const recommend = await prisma.placeRecommend.findUnique({
      where: { id: momentId.slice("recommend-".length) },
      select: { userId: true },
    });
    return recommend?.userId ?? null;
  }

  const journal = await prisma.journalEntry.findUnique({
    where: { id: momentId },
    select: { userId: true },
  });
  if (journal) return journal.userId;

  const hint = hintedOwnerId?.trim();
  if (!hint) return null;
  const owner = await prisma.user.findUnique({
    where: { id: hint },
    select: { id: true },
  });
  return owner?.id ?? null;
}

async function notifyLike(
  ownerId: string | null,
  actorId: string,
  momentId: string,
): Promise<void> {
  if (!ownerId || ownerId === actorId) return;
  const existing = await prisma.notification.findFirst({
    where: {
      userId: ownerId,
      actorId,
      kind: "like",
      momentId,
      readAt: null,
    },
    select: { id: true },
  });
  if (existing) return;
  await createNotification({
    userId: ownerId,
    actorId,
    kind: "like",
    momentId,
  });
}

async function clearLikeNotice(
  actorId: string,
  momentId: string,
): Promise<void> {
  await prisma.notification.deleteMany({
    where: { actorId, kind: "like", momentId },
  });
}

export async function momentLikeStatus(
  userId: string,
  momentIds: string[],
): Promise<Record<string, MomentLikeState>> {
  const out: Record<string, MomentLikeState> = {};
  for (const id of momentIds) out[id] = { liked: false, count: 0 };
  if (momentIds.length === 0) return out;

  const [counts, mine] = await Promise.all([
    prisma.momentLike.groupBy({
      by: ["momentId"],
      where: { momentId: { in: momentIds } },
      _count: { _all: true },
    }),
    prisma.momentLike.findMany({
      where: { userId, momentId: { in: momentIds } },
      select: { momentId: true },
    }),
  ]);

  for (const row of counts) {
    const current = out[row.momentId];
    if (current) current.count = row._count._all;
  }
  for (const row of mine) {
    const current = out[row.momentId];
    if (current) current.liked = true;
  }
  return out;
}

export async function likeMoment(
  userId: string,
  momentId: string,
  hintedOwnerId?: string | null,
): Promise<MomentLikeState> {
  const existing = await prisma.momentLike.findUnique({
    where: { userId_momentId: { userId, momentId } },
    select: { id: true },
  });
  if (!existing) {
    try {
      await prisma.momentLike.create({ data: { userId, momentId } });
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: string }).code)
          : "";
      if (code !== "P2002") throw err;
    }
    const ownerId = await resolveOwnerId(momentId, hintedOwnerId);
    await notifyLike(ownerId, userId, momentId);
  }
  return stateFor(userId, momentId);
}

export async function unlikeMoment(
  userId: string,
  momentId: string,
): Promise<MomentLikeState> {
  const removed = await prisma.momentLike.deleteMany({
    where: { userId, momentId },
  });
  if (removed.count > 0) {
    await clearLikeNotice(userId, momentId);
  }
  return stateFor(userId, momentId);
}

/** Drop likes and like notices when the moment itself is gone. */
export async function deleteMomentLikes(momentId: string): Promise<void> {
  await prisma.$transaction([
    prisma.momentLike.deleteMany({ where: { momentId } }),
    prisma.notification.deleteMany({ where: { kind: "like", momentId } }),
  ]);
}
