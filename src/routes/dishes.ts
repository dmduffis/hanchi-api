import { Router } from "express";
import {
  getDishHandler,
  recommendDishHandler,
  unrecommendDishHandler,
} from "../controllers/dishesController";
import { requireAuth } from "../middleware/auth";

export const dishesRouter = Router();

dishesRouter.get("/:id", requireAuth, getDishHandler);
dishesRouter.post("/:id/recommend", requireAuth, recommendDishHandler);
dishesRouter.delete("/:id/recommend", requireAuth, unrecommendDishHandler);
