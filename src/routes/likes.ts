import { Router } from "express";

import {
  likeMomentHandler,
  momentLikeStatusHandler,
  unlikeMomentHandler,
} from "../controllers/likesController";
import { requireAuth } from "../middleware/auth";

export const likesRouter = Router();

likesRouter.use(requireAuth);
likesRouter.post("/status", momentLikeStatusHandler);
likesRouter.post("/", likeMomentHandler);
likesRouter.delete("/", unlikeMomentHandler);
