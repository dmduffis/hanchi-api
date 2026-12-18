import { Router } from "express";
import {
  getDishHandler,
  recommendDishHandler,
  addDishPhotoHandler,
  deleteDishPhotoHandler,
  removeDishPhotoHandler,
  replaceDishPhotoHandler,
  unrecommendDishHandler,
} from "../controllers/dishesController";
import { requireAuth } from "../middleware/auth";

export const dishesRouter = Router();

dishesRouter.put("/:id/photo", requireAuth, replaceDishPhotoHandler);
dishesRouter.delete("/:id/photo", requireAuth, removeDishPhotoHandler);
dishesRouter.post("/:id/photos", requireAuth, addDishPhotoHandler);
dishesRouter.delete("/:id/photos/:photoId", requireAuth, deleteDishPhotoHandler);
dishesRouter.get("/:id", requireAuth, getDishHandler);
dishesRouter.post("/:id/recommend", requireAuth, recommendDishHandler);
dishesRouter.delete("/:id/recommend", requireAuth, unrecommendDishHandler);
