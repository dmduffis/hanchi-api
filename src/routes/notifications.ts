import { Router } from "express";

import {
  getNotificationPreferencesHandler,
  listNotificationsHandler,
  markNotificationReadHandler,
  markNotificationsReadHandler,
  registerDeviceHandler,
  revokeDeviceHandler,
  unreadNotificationsHandler,
  updateNotificationPreferencesHandler,
} from "../controllers/notificationsController";
import { requireAuth } from "../middleware/auth";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);
notificationsRouter.get("/", listNotificationsHandler);
notificationsRouter.get("/unread", unreadNotificationsHandler);
notificationsRouter.get("/preferences", getNotificationPreferencesHandler);
notificationsRouter.patch("/preferences", updateNotificationPreferencesHandler);
notificationsRouter.post("/devices", registerDeviceHandler);
notificationsRouter.post("/devices/revoke", revokeDeviceHandler);
notificationsRouter.post("/read", markNotificationsReadHandler);
notificationsRouter.post("/:id/read", markNotificationReadHandler);
