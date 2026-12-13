import { Router } from "express";
import {
  getCommunityHandler,
  listCommunitiesHandler,
  listCommunityDishesHandler,
  listCommunityPoisHandler,
} from "../controllers/communitiesController";
import { listCommunityJournalHandler } from "../controllers/journalController";
import { requireAuth } from "../middleware/auth";

export const communitiesRouter = Router();

communitiesRouter.get("/", listCommunitiesHandler);
communitiesRouter.get("/:id/dishes", listCommunityDishesHandler);
communitiesRouter.get("/:id/pois", listCommunityPoisHandler);
communitiesRouter.get("/:id/journal", requireAuth, listCommunityJournalHandler);
communitiesRouter.get("/:id", getCommunityHandler);
