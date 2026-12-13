import { Router } from "express";

import {
  createRecommendationHandler,
  deleteRecommendationHandler,
  getRecommendationPlaceHandler,
  listRecommendFeedHandler,
  lookupPlacesHandler,
} from "../controllers/recommendationsController";
import { requireAuth } from "../middleware/auth";

export const recommendationsRouter = Router();

recommendationsRouter.get("/lookup", requireAuth, lookupPlacesHandler);
recommendationsRouter.get("/feed", requireAuth, listRecommendFeedHandler);
recommendationsRouter.post("/", requireAuth, createRecommendationHandler);
recommendationsRouter.get("/:id", requireAuth, getRecommendationPlaceHandler);
recommendationsRouter.delete("/:id", requireAuth, deleteRecommendationHandler);
