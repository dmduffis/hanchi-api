import { Prisma } from "@prisma/client";

import { createNotification } from "./notifications";
import { prisma } from "./prisma";
import { normalizeMomentId, normalizeMomentIds } from "./momentLikes";

const BODY_MAX = 400;
const EDIT_WINDOW_MS = 5 * 60 * 1000;

export type CommentAuthor = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  cultures: string[];
};

export type CommentReply = {
  id: string;
  body: string;
  createdAt: string;
  author: CommentAuthor;
  likeCount: number;
  liked: boolean;
  replyTo: { id: string; displayName: string } | null;
};

export type CommentThread = {
  id: string;
  body: string;
  createdAt: string;
  author: CommentAuthor;
  likeCount: number;
  liked: boolean;
  replies: CommentReply[];
};

type CommentRow = {
  id: string;
  momentId: string;
  body: string;
  parentId: string | null;
  createdAt: Date;
  user: CommentAuthor;
  replyToUser: { id: string; displayName: string } | null;
  _count: { likes: number };
  likes: { id: string }[];
};

const commentInclude = {
  user: {
    select: {
      id: true,
      displayName: true,
      avatarUrl: true,
      cultures: true,
    },
  },
  replyToUser: { select: { id: true, displayName: true } },
  _count: { select: { likes: true } },
} as const;

function likesFor(userId: string) {
  return { where: { userId }, select: { id: true } };
}

function toReply(row: CommentRow): CommentReply {
  return {
    id: row.id,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    author: row.user,
    likeCount: row._count.likes,
    liked: row.likes.length > 0,
    replyTo: row.replyToUser,
  };
}

export function commentBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const body = raw.trim();
  if (!body || body.length > BODY_MAX) return null;
  return body;
}

export type CommentPreview = {
  authorName: string;
  body: string;
  culture: string | null;
};

export async function commentCounts(momentIds: string[]): Promise<{
  counts: Record<string, number>;
  latest: Record<string, CommentPreview>;
}> {
  const ids = normalizeMomentIds(momentIds);
  const counts: Record<string, number> = {};
  const latest: Record<string, CommentPreview> = {};
  for (const id of ids) counts[id] = 0;
  if (ids.length === 0) return { counts, latest };
  const [rows, newest] = await Promise.all([
    prisma.momentComment.groupBy({
      by: ["momentId"],
      where: { momentId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.$queryRaw<
      Array<{
        momentId: string;
        body: string;
        displayName: string;
        culture: string | null;
      }>
    >(Prisma.sql`
      SELECT DISTINCT ON (c."momentId")
        c."momentId" AS "momentId",
        c."body" AS "body",
        u."displayName" AS "displayName",
        u."cultures"[1] AS "culture"
      FROM "MomentComment" c
      JOIN "User" u ON u."id" = c."userId"
      JOIN "JournalEntry" j ON j."id" = c."momentId"
      WHERE c."momentId" IN (${Prisma.join(ids)})
        AND c."userId" <> j."userId"
      ORDER BY c."momentId", c."createdAt" DESC
    `),
  ]);
  for (const row of rows) counts[row.momentId] = row._count._all;
  for (const row of newest) {
    latest[row.momentId] = {
      authorName: row.displayName.trim() || "Someone",
      body: row.body,
      culture: row.culture,
    };
  }
  return { counts, latest };
}

export async function listComments(
  userId: string,
  momentId: string,
): Promise<CommentThread[] | null> {
  const moment = await prisma.journalEntry.findUnique({
    where: { id: momentId },
    select: { id: true },
  });
  if (!moment) return null;

  const rows = await prisma.momentComment.findMany({
    where: { momentId },
    orderBy: { createdAt: "asc" },
    include: { ...commentInclude, likes: likesFor(userId) },
  });

  const replies = new Map<string, CommentReply[]>();
  const threads: CommentThread[] = [];
  for (const row of rows) {
    if (row.parentId) {
      const list = replies.get(row.parentId) ?? [];
      list.push(toReply(row));
      replies.set(row.parentId, list);
      continue;
    }
    threads.push({
      id: row.id,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      author: row.user,
      likeCount: row._count.likes,
      liked: row.likes.length > 0,
      replies: [],
    });
  }
  for (const thread of threads) {
    thread.replies = replies.get(thread.id) ?? [];
  }
  threads.reverse();
  return threads;
}

export async function createComment(
  userId: string,
  momentId: string,
  body: string,
  parentId: string | null,
): Promise<
  | { ok: true; parentId: string | null; comment: CommentReply }
  | { ok: false; status: number; error: string }
> {
  const moment = await prisma.journalEntry.findUnique({
    where: { id: momentId },
    select: { id: true, userId: true },
  });
  if (!moment) {
    return { ok: false, status: 404, error: "That post is no longer available." };
  }

  let rootId: string | null = null;
  let replyToUserId: string | null = null;
  let replyTargetId: string | null = null;
  if (parentId) {
    const parent = await prisma.momentComment.findUnique({
      where: { id: parentId },
      select: { id: true, momentId: true, parentId: true, userId: true },
    });
    if (!parent || parent.momentId !== momentId) {
      return { ok: false, status: 400, error: "Reply to a comment on this post." };
    }
    rootId = parent.parentId ?? parent.id;
    replyTargetId = parent.userId;
    if (parent.parentId) replyToUserId = parent.userId;
  }

  const created = await prisma.momentComment.create({
    data: {
      momentId,
      userId,
      body,
      parentId: rootId,
      replyToUserId,
    },
    include: { ...commentInclude, likes: likesFor(userId) },
  });

  const notices: Array<{ userId: string; kind: "comment" | "reply" }> = [];
  if (replyTargetId && replyTargetId !== userId) {
    notices.push({ userId: replyTargetId, kind: "reply" });
  }
  if (
    moment.userId !== userId &&
    !notices.some((notice) => notice.userId === moment.userId)
  ) {
    notices.push({ userId: moment.userId, kind: "comment" });
  }
  await Promise.all(
    notices.map((notice) =>
      createNotification({
        userId: notice.userId,
        actorId: userId,
        kind: notice.kind,
        momentId,
        commentId: created.id,
      }),
    ),
  );

  return { ok: true, parentId: rootId, comment: toReply(created) };
}

async function likeState(
  userId: string,
  commentId: string,
): Promise<{ liked: boolean; likeCount: number } | null> {
  const comment = await prisma.momentComment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      _count: { select: { likes: true } },
      likes: likesFor(userId),
    },
  });
  if (!comment) return null;
  return {
    liked: comment.likes.length > 0,
    likeCount: comment._count.likes,
  };
}

export async function likeComment(
  userId: string,
  commentId: string,
): Promise<{ liked: boolean; likeCount: number } | null> {
  const comment = await prisma.momentComment.findUnique({
    where: { id: commentId },
    select: { id: true },
  });
  if (!comment) return null;
  try {
    await prisma.momentCommentLike.create({ data: { userId, commentId } });
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code !== "P2002") throw err;
  }
  return likeState(userId, commentId);
}

export async function updateComment(
  userId: string,
  commentId: string,
  body: string,
): Promise<
  | { ok: true; comment: CommentReply }
  | { ok: false; status: number; error: string }
> {
  const comment = await prisma.momentComment.findUnique({
    where: { id: commentId },
    select: { id: true, userId: true, createdAt: true },
  });
  if (!comment) {
    return { ok: false, status: 404, error: "Comment not found" };
  }
  if (comment.userId !== userId) {
    return { ok: false, status: 403, error: "You can only edit your own comment." };
  }
  if (Date.now() - comment.createdAt.getTime() > EDIT_WINDOW_MS) {
    return {
      ok: false,
      status: 403,
      error: "Comments can only be edited for a few minutes.",
    };
  }
  const updated = await prisma.momentComment.update({
    where: { id: commentId },
    data: { body },
    include: { ...commentInclude, likes: likesFor(userId) },
  });
  return { ok: true, comment: toReply(updated) };
}

export async function deleteComment(
  userId: string,
  commentId: string,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const comment = await prisma.momentComment.findUnique({
    where: { id: commentId },
    select: { id: true, userId: true, momentId: true },
  });
  if (!comment) {
    return { ok: false, status: 404, error: "Comment not found" };
  }
  if (comment.userId !== userId) {
    return { ok: false, status: 403, error: "You can only delete your own comment." };
  }
  await prisma.momentComment.delete({ where: { id: commentId } });
  const remaining = await prisma.momentComment.count({
    where: { momentId: comment.momentId, userId },
  });
  if (remaining === 0) {
    await prisma.notification.deleteMany({
      where: {
        actorId: userId,
        kind: { in: ["comment", "reply"] },
        momentId: comment.momentId,
      },
    });
  }
  return { ok: true };
}

export async function unlikeComment(
  userId: string,
  commentId: string,
): Promise<{ liked: boolean; likeCount: number } | null> {
  const comment = await prisma.momentComment.findUnique({
    where: { id: commentId },
    select: { id: true },
  });
  if (!comment) return null;
  await prisma.momentCommentLike.deleteMany({
    where: { userId, commentId },
  });
  return likeState(userId, commentId);
}

export { normalizeMomentId };
