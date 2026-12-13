import { Router } from "express";
import { listUserCollectionsHandler } from "../controllers/collectionsController";
import { listUserJournalHandler } from "../controllers/journalController";
import { listUserFavoritesHandler } from "../controllers/favoritesController";
import { listUserStampsHandler } from "../controllers/stampsController";
import {
  followUserHandler,
  getMeHandler,
  getUserHandler,
  searchUsersHandler,
  listMyFollowingHandler,
  listMyRecommendsHandler,
  listUserRecommendsHandler,
  unfollowUserHandler,
  updateMeHandler,
} from "../controllers/usersController";
import { requireAuth } from "../middleware/auth";

export const usersRouter = Router();

usersRouter.get("/me", requireAuth, getMeHandler);
usersRouter.get("/me/following", requireAuth, listMyFollowingHandler);
usersRouter.get("/me/recommends", requireAuth, listMyRecommendsHandler);
usersRouter.get("/:id/recommends", requireAuth, listUserRecommendsHandler);
usersRouter.patch("/me", requireAuth, updateMeHandler);
usersRouter.get("/search", requireAuth, searchUsersHandler);
usersRouter.get("/:id/stamps", requireAuth, listUserStampsHandler);
usersRouter.get("/:id/journal", requireAuth, listUserJournalHandler);
usersRouter.get("/:id/collections", requireAuth, listUserCollectionsHandler);
usersRouter.get("/:id/favorites", requireAuth, listUserFavoritesHandler);
usersRouter.get("/:id", requireAuth, getUserHandler);
usersRouter.post("/:id/follow", requireAuth, followUserHandler);
usersRouter.delete("/:id/follow", requireAuth, unfollowUserHandler);
