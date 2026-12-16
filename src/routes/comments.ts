import { Router } from "express";

import {
  commentCountsHandler,
  createCommentHandler,
  likeCommentHandler,
  listCommentsHandler,
  unlikeCommentHandler,
} from "../controllers/commentsController";
import { requireAuth } from "../middleware/auth";

export const commentsRouter = Router();

commentsRouter.use(requireAuth);
commentsRouter.post("/counts", commentCountsHandler);
commentsRouter.get("/", listCommentsHandler);
commentsRouter.post("/", createCommentHandler);
commentsRouter.post("/:id/like", likeCommentHandler);
commentsRouter.delete("/:id/like", unlikeCommentHandler);
