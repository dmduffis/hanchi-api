import { Router } from "express";

import {
  createRecommendationHandler,
  lookupPlacesHandler,
} from "../controllers/recommendationsController";
import { requireAuth } from "../middleware/auth";

export const recommendationsRouter = Router();

recommendationsRouter.get("/lookup", requireAuth, lookupPlacesHandler);
recommendationsRouter.post("/", requireAuth, createRecommendationHandler);
