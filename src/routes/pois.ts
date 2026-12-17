import { Router } from "express";
import {
  createRestaurantDishHandler,
  listRestaurantDishesHandler,
} from "../controllers/dishesController";
import { listPoiJournalHandler } from "../controllers/journalController";
import {
  getPoiHandler,
  listPoisHandler,
  recommendPoiHandler,
  unrecommendPoiHandler,
} from "../controllers/poisController";
import { optionalAuth, requireAuth } from "../middleware/auth";

export const poisRouter = Router();

poisRouter.get("/", listPoisHandler);
poisRouter.get("/:id/journal", requireAuth, listPoiJournalHandler);
poisRouter.get("/:id/dishes", requireAuth, listRestaurantDishesHandler);
poisRouter.post("/:id/dishes", requireAuth, createRestaurantDishHandler);
poisRouter.get("/:id", optionalAuth, getPoiHandler);
poisRouter.post("/:id/recommend", requireAuth, recommendPoiHandler);
poisRouter.delete("/:id/recommend", requireAuth, unrecommendPoiHandler);
