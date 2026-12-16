import type { Request, Response, NextFunction } from "express";

import {
  cancelGatheringForHost,
  createGatheringForHost,
  getGatheringForViewer,
  inviteToGathering,
  joinGathering,
  leaveGathering,
  listGatheringsForViewer,
  parseCreateGathering,
  parseUpdateGathering,
  updateGatheringForHost,
  type GatheringMutation,
} from "../lib/gatherings";
import type { AuthenticatedRequest } from "../middleware/auth";

function gatheringIdOf(req: Request): string | null {
  const id = req.params.id;
  if (!id || Array.isArray(id)) return null;
  return id;
}

function sendMutation(res: Response, result: GatheringMutation, status = 200): void {
  if (!result.ok) {
    res.status(result.error.status).json({ error: result.error.error });
    return;
  }
  if ("left" in result) {
    res.status(status).json({ left: true });
    return;
  }
  res.status(status).json(result.gathering);
}

function parseLimit(value: unknown): number | null {
  if (value == null || value === "") return 40;
  if (typeof value !== "string") return null;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  return limit;
}

/** GET /gatherings?scope=upcoming|mine&limit= */
export async function listGatheringsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const scopeRaw = req.query.scope;
    const scope = scopeRaw == null || scopeRaw === "" ? "upcoming" : scopeRaw;
    if (scope !== "upcoming" && scope !== "mine") {
      res.status(400).json({ error: "Choose upcoming or mine" });
      return;
    }

    const limit = parseLimit(req.query.limit);
    if (limit == null) {
      res.status(400).json({ error: "Limit must be a whole number from 1 to 100" });
      return;
    }

    const viewerId = (req as AuthenticatedRequest).userId;
    const gatherings = await listGatheringsForViewer(viewerId, scope, limit);
    res.json(gatherings);
  } catch (err) {
    next(err);
  }
}

/** GET /gatherings/:id */
export async function getGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = req.params.id;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }

    const viewerId = (req as AuthenticatedRequest).userId;
    const gathering = await getGatheringForViewer(viewerId, id);
    if (!gathering) {
      res.status(404).json({ error: "Gathering not found" });
      return;
    }
    res.json(gathering);
  } catch (err) {
    next(err);
  }
}

/** POST /gatherings */
export async function createGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const parsed = await parseCreateGathering(userId, req.body);
    if (!parsed.ok) {
      res.status(parsed.error.status).json({ error: parsed.error.error });
      return;
    }

    const created = await createGatheringForHost(userId, parsed.input);
    if (!created.ok) {
      res.status(created.error.status).json({ error: created.error.error });
      return;
    }
    res.status(201).json(created.gathering);
  } catch (err) {
    next(err);
  }
}

/** POST /gatherings/:id/invite  { userId } */
export async function inviteGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = gatheringIdOf(req);
    if (!id) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }
    const userId =
      req.body && typeof req.body.userId === "string" ? req.body.userId : "";
    const result = await inviteToGathering(
      (req as AuthenticatedRequest).userId,
      id,
      userId,
    );
    sendMutation(res, result);
  } catch (err) {
    next(err);
  }
}

/** POST /gatherings/:id/join */
export async function joinGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = gatheringIdOf(req);
    if (!id) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }
    const result = await joinGathering((req as AuthenticatedRequest).userId, id);
    sendMutation(res, result);
  } catch (err) {
    next(err);
  }
}

/** POST /gatherings/:id/leave */
export async function leaveGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = gatheringIdOf(req);
    if (!id) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }
    const result = await leaveGathering((req as AuthenticatedRequest).userId, id);
    sendMutation(res, result);
  } catch (err) {
    next(err);
  }
}

/** PATCH /gatherings/:id */
export async function updateGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = gatheringIdOf(req);
    if (!id) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }
    const userId = (req as AuthenticatedRequest).userId;
    const parsed = await parseUpdateGathering(userId, req.body);
    if (!parsed.ok) {
      res.status(parsed.error.status).json({ error: parsed.error.error });
      return;
    }
    const result = await updateGatheringForHost(userId, id, parsed.patch);
    sendMutation(res, result);
  } catch (err) {
    next(err);
  }
}

/** POST /gatherings/:id/cancel */
export async function cancelGatheringHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = gatheringIdOf(req);
    if (!id) {
      res.status(400).json({ error: "Gathering id is required" });
      return;
    }
    const result = await cancelGatheringForHost((req as AuthenticatedRequest).userId, id);
    sendMutation(res, result);
  } catch (err) {
    next(err);
  }
}
