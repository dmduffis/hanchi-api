import { Router } from "express";

import {
  cancelGatheringHandler,
  createGatheringHandler,
  getGatheringHandler,
  joinGatheringHandler,
  leaveGatheringHandler,
  listGatheringsHandler,
  updateGatheringHandler,
} from "../controllers/gatheringsController";
import { requireAuth } from "../middleware/auth";

export const gatheringsRouter = Router();

gatheringsRouter.use(requireAuth);

gatheringsRouter.get("/", listGatheringsHandler);
gatheringsRouter.post("/", createGatheringHandler);
gatheringsRouter.post("/:id/join", joinGatheringHandler);
gatheringsRouter.post("/:id/leave", leaveGatheringHandler);
gatheringsRouter.post("/:id/cancel", cancelGatheringHandler);
gatheringsRouter.patch("/:id", updateGatheringHandler);
gatheringsRouter.get("/:id", getGatheringHandler);
