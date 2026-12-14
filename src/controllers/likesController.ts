import type { Request, Response, NextFunction } from "express";

import {
  likeMoment,
  momentLikeStatus,
  normalizeMomentId,
  normalizeMomentIds,
  unlikeMoment,
} from "../lib/momentLikes";
import type { AuthenticatedRequest } from "../middleware/auth";

/** POST /likes/status — liked state and counts for the signed-in account. */
export async function momentLikeStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const momentIds = normalizeMomentIds(
      (req.body as { momentIds?: unknown } | undefined)?.momentIds,
    );
    const likes = await momentLikeStatus(userId, momentIds);
    res.json({ likes });
  } catch (err) {
    next(err);
  }
}

/** POST /likes — like a moment as the signed-in account. */
export async function likeMomentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const body = (req.body ?? {}) as {
      momentId?: unknown;
      ownerId?: unknown;
    };
    const momentId = normalizeMomentId(body.momentId);
    if (!momentId) {
      res.status(400).json({ error: "momentId is required" });
      return;
    }
    const ownerId = typeof body.ownerId === "string" ? body.ownerId : null;
    const state = await likeMoment(userId, momentId, ownerId);
    res.status(201).json({ momentId, ...state });
  } catch (err) {
    next(err);
  }
}

/** DELETE /likes — remove this account's like. */
export async function unlikeMomentHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const body = (req.body ?? {}) as { momentId?: unknown };
    const momentId =
      normalizeMomentId(body.momentId) ??
      normalizeMomentId(req.query.momentId);
    if (!momentId) {
      res.status(400).json({ error: "momentId is required" });
      return;
    }
    const state = await unlikeMoment(userId, momentId);
    res.json({ momentId, ...state });
  } catch (err) {
    next(err);
  }
}
