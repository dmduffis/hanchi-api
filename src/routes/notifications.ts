import { Router } from "express";

import {
  listNotificationsHandler,
  markNotificationsReadHandler,
  unreadNotificationsHandler,
} from "../controllers/notificationsController";
import { requireAuth } from "../middleware/auth";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);
notificationsRouter.get("/", listNotificationsHandler);
notificationsRouter.get("/unread", unreadNotificationsHandler);
notificationsRouter.post("/read", markNotificationsReadHandler);
