import { Router } from "express";

import {
  commentCountsHandler,
  createCommentHandler,
  deleteCommentHandler,
  likeCommentHandler,
  listCommentsHandler,
  unlikeCommentHandler,
  updateCommentHandler,
} from "../controllers/commentsController";
import { requireAuth } from "../middleware/auth";

export const commentsRouter = Router();

commentsRouter.use(requireAuth);
commentsRouter.post("/counts", commentCountsHandler);
commentsRouter.get("/", listCommentsHandler);
commentsRouter.post("/", createCommentHandler);
commentsRouter.patch("/:id", updateCommentHandler);
commentsRouter.delete("/:id", deleteCommentHandler);
commentsRouter.post("/:id/like", likeCommentHandler);
commentsRouter.delete("/:id/like", unlikeCommentHandler);
