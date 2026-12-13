import { Router } from "express";
import {
  createStampHandler,
  deleteStampHandler,
  listStampFeedHandler,
  toggleStampHandler,
} from "../controllers/stampsController";
import { requireAuth } from "../middleware/auth";

export const stampsRouter = Router();

stampsRouter.get("/", requireAuth, listStampFeedHandler);
stampsRouter.post("/", requireAuth, createStampHandler);
stampsRouter.post("/toggle", requireAuth, toggleStampHandler);
stampsRouter.delete("/", requireAuth, deleteStampHandler);
