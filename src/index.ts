import "dotenv/config";
import cors from "cors";
import express from "express";
import { adminRouter } from "./routes/admin";
import { communitiesRouter } from "./routes/communities";
import { dishesRouter } from "./routes/dishes";
import { favoritesRouter } from "./routes/favorites";
import { gatheringsRouter } from "./routes/gatherings";
import { collectionsRouter } from "./routes/collections";
import { journalRouter } from "./routes/journal";
import { commentsRouter } from "./routes/comments";
import { likesRouter } from "./routes/likes";
import { mediaRouter } from "./routes/media";
import { notificationsRouter } from "./routes/notifications";
import { poisRouter } from "./routes/pois";
import { recommendationsRouter } from "./routes/recommendations";
import { routesRouter } from "./routes/routes";
import { searchRouter } from "./routes/search";
import { stampsRouter } from "./routes/stamps";
import { usersRouter } from "./routes/users";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { startNotificationJobs } from "./lib/notificationJobs";

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(cors());
// Base64 JPEG payloads: binary limit + ~33% encoding + JSON wrapper.
// Keep well above client compressed size; still capped by media handler.
app.use(express.json({ limit: "15mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "hanchi-api" });
});

app.use("/communities", communitiesRouter);
app.use("/dishes", dishesRouter);
app.use("/pois", poisRouter);
app.use("/recommendations", recommendationsRouter);
app.use("/stamps", stampsRouter);
app.use("/favorites", favoritesRouter);
app.use("/gatherings", gatheringsRouter);
app.use("/collections", collectionsRouter);
app.use("/journal", journalRouter);
app.use("/likes", likesRouter);
app.use("/comments", commentsRouter);
app.use("/media", mediaRouter);
app.use("/users", usersRouter);
app.use("/notifications", notificationsRouter);
app.use("/routes", routesRouter);
app.use("/search", searchRouter);
app.use("/admin", adminRouter);

app.use(notFoundHandler);
app.use(errorHandler);

app.listen(port, "0.0.0.0", () => {
  console.log(`hanchi-api listening on http://0.0.0.0:${port}`);
  startNotificationJobs();
});
