import type { NextFunction, Request, Response } from "express";

import {
  commentBody,
  commentCounts,
  createComment,
  deleteComment,
  likeComment,
  listComments,
  normalizeMomentId,
  unlikeComment,
  updateComment,
} from "../lib/momentComments";
import { normalizeMomentIds } from "../lib/momentLikes";
import type { AuthenticatedRequest } from "../middleware/auth";

/** POST /comments/counts — comment totals for the posts on screen. */
export async function commentCountsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const momentIds = normalizeMomentIds(
      (req.body as { momentIds?: unknown } | undefined)?.momentIds,
    );
    const { counts, latest } = await commentCounts(momentIds);
    res.json({ counts, latest });
  } catch (err) {
    next(err);
  }
}

/** GET /comments?momentId= — one level of replies under each comment. */
export async function listCommentsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const momentId = normalizeMomentId(req.query.momentId);
    if (!momentId) {
      res.status(400).json({ error: "momentId is required" });
      return;
    }
    const comments = await listComments(userId, momentId);
    if (!comments) {
      res.status(404).json({ error: "That post is no longer available." });
      return;
    }
    res.json({ comments });
  } catch (err) {
    next(err);
  }
}

/** POST /comments — comment on a post, or reply to a comment. */
export async function createCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const body = (req.body ?? {}) as {
      momentId?: unknown;
      body?: unknown;
      parentId?: unknown;
    };
    const momentId = normalizeMomentId(body.momentId);
    const text = commentBody(body.body);
    const parentId = normalizeMomentId(body.parentId);
    if (!momentId) {
      res.status(400).json({ error: "momentId is required" });
      return;
    }
    if (!text) {
      res.status(400).json({ error: "Write a comment" });
      return;
    }
    const result = await createComment(userId, momentId, text, parentId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      parentId: result.parentId,
      comment: result.comment,
    });
  } catch (err) {
    next(err);
  }
}

/** PATCH /comments/:id — the author edits their comment within a few minutes. */
export async function updateCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const commentId = normalizeMomentId(req.params.id);
    const text = commentBody((req.body as { body?: unknown } | undefined)?.body);
    if (!commentId) {
      res.status(400).json({ error: "Comment not found" });
      return;
    }
    if (!text) {
      res.status(400).json({ error: "Write a comment" });
      return;
    }
    const result = await updateComment(userId, commentId, text);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ comment: result.comment });
  } catch (err) {
    next(err);
  }
}

/** DELETE /comments/:id — the author removes their comment. Replies go with it. */
export async function deleteCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const commentId = normalizeMomentId(req.params.id);
    if (!commentId) {
      res.status(400).json({ error: "Comment not found" });
      return;
    }
    const result = await deleteComment(userId, commentId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/** POST /comments/:id/like */
export async function likeCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const commentId = normalizeMomentId(req.params.id);
    if (!commentId) {
      res.status(400).json({ error: "Comment not found" });
      return;
    }
    const state = await likeComment(userId, commentId);
    if (!state) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }
    res.status(201).json(state);
  } catch (err) {
    next(err);
  }
}

/** DELETE /comments/:id/like */
export async function unlikeCommentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const commentId = normalizeMomentId(req.params.id);
    if (!commentId) {
      res.status(400).json({ error: "Comment not found" });
      return;
    }
    const state = await unlikeComment(userId, commentId);
    if (!state) {
      res.status(404).json({ error: "Comment not found" });
      return;
    }
    res.json(state);
  } catch (err) {
    next(err);
  }
}
