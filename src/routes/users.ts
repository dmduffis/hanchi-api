import { Router } from "express";
import { listUserJournalHandler } from "../controllers/journalController";
import { listUserFavoritesHandler } from "../controllers/favoritesController";
import { listUserStampsHandler } from "../controllers/stampsController";
import {
  followUserHandler,
  getMeHandler,
  getUserHandler,
  searchUsersHandler,
  listMyRecommendsHandler,
  unfollowUserHandler,
  updateMeHandler,
} from "../controllers/usersController";
import { requireAuth } from "../middleware/auth";

export const usersRouter = Router();

usersRouter.get("/me", requireAuth, getMeHandler);
usersRouter.get("/me/recommends", requireAuth, listMyRecommendsHandler);
usersRouter.patch("/me", requireAuth, updateMeHandler);
usersRouter.get("/search", requireAuth, searchUsersHandler);
usersRouter.get("/:id/stamps", requireAuth, listUserStampsHandler);
usersRouter.get("/:id/journal", requireAuth, listUserJournalHandler);
usersRouter.get("/:id/favorites", requireAuth, listUserFavoritesHandler);
usersRouter.get("/:id", requireAuth, getUserHandler);
usersRouter.post("/:id/follow", requireAuth, followUserHandler);
usersRouter.delete("/:id/follow", requireAuth, unfollowUserHandler);
