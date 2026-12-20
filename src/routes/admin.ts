import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import {
  syncAllYelpHandler,
  syncCommunityYelpHandler,
  syncMetroYelpHandler,
} from "../controllers/yelpSyncController";
import { runNotificationJobs } from "../lib/notificationJobs";

export const adminRouter = Router();

adminRouter.post("/sync/yelp", syncAllYelpHandler);
adminRouter.post("/sync/yelp/metro/:metroId", syncMetroYelpHandler);
adminRouter.post("/sync/yelp/:id", syncCommunityYelpHandler);

adminRouter.post(
  "/jobs/notifications",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expected = process.env.SYNC_SECRET?.trim();
      if (!expected) {
        res.status(503).json({
          error: "SYNC_SECRET is not configured on the server",
        });
        return;
      }
      const provided = req.header("x-sync-secret")?.trim();
      if (!provided || provided !== expected) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const result = await runNotificationJobs();
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  },
);
