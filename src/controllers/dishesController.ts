import type { NextFunction, Request, Response } from "express";
import { Prisma, type Dish } from "@prisma/client";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth";
import { dishNameKey, dishNamesNear } from "../lib/dishName";
import { deleteMediaPublicUrl, resolveApprovedMedia } from "./mediaController";

const NAME_MAX = 80;
const CATEGORY_MAX = 40;
const NOTE_MAX = 160;
const MOMENT_LIMIT = 30;
const FACE_LIMIT = 3;
const GALLERY_LIMIT = 24;

function trimmed(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  return text.slice(0, max);
}

function mapDish(
  dish: Dish,
  extras?: {
    recommendationCount?: number;
    poiName?: string;
    communityId?: string | null;
    ethnicities?: string[];
  },
) {
  return {
    id: dish.id,
    poiId: dish.poiId,
    name: dish.name,
    description: dish.note ?? dish.description,
    priceRange: dish.priceRange,
    imageUrl: dish.imageUrl,
    category: dish.category,
    note: dish.note,
    lastReportedAt: dish.lastReportedAt?.toISOString() ?? null,
    recommendationCount: extras?.recommendationCount ?? 0,
    ...(extras?.poiName != null ? { poiName: extras.poiName } : {}),
    ...(extras && "communityId" in extras
      ? { communityId: extras.communityId ?? null }
      : {}),
    ...(extras?.ethnicities ? { ethnicities: extras.ethnicities } : {}),
  };
}

async function recommendationCounts(dishIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (dishIds.length === 0) return counts;
  const rows = await prisma.dishRecommend.groupBy({
    by: ["dishId"],
    where: { dishId: { in: dishIds } },
    _count: { _all: true },
  });
  for (const row of rows) counts.set(row.dishId, row._count._all);
  return counts;
}

const recommenderSelect = {
  user: {
    select: { id: true, displayName: true, avatarUrl: true, cultures: true },
  },
} as const;

async function recommendSummary(dishId: string, viewerId: string) {
  const [total, mine, follows] = await Promise.all([
    prisma.dishRecommend.count({ where: { dishId } }),
    prisma.dishRecommend.findUnique({
      where: { userId_dishId: { userId: viewerId, dishId } },
      select: { userId: true },
    }),
    prisma.userFollow.findMany({
      where: { followerId: viewerId },
      select: { followingId: true },
    }),
  ]);
  const friendIds = follows.map((row) => row.followingId);
  const friends =
    friendIds.length === 0
      ? []
      : await prisma.dishRecommend.findMany({
          where: { dishId, userId: { in: friendIds } },
          orderBy: { createdAt: "desc" },
          take: FACE_LIMIT,
          select: recommenderSelect,
        });
  const remaining = FACE_LIMIT - friends.length;
  const others =
    remaining <= 0
      ? []
      : await prisma.dishRecommend.findMany({
          where: {
            dishId,
            userId: { notIn: friends.map((row) => row.user.id) },
          },
          orderBy: { createdAt: "desc" },
          take: remaining,
          select: recommenderSelect,
        });
  return {
    total,
    mine: mine != null,
    people: [...friends, ...others].map((row) => ({
      id: row.user.id,
      displayName: row.user.displayName,
      avatarUrl: row.user.avatarUrl,
      cultures: row.user.cultures ?? [],
    })),
  };
}

/** Approved dish photo owned by the caller. Empty means no photo was sent. */
async function dishPhotoUrl(
  userId: string,
  mediaId: unknown,
): Promise<{ imageUrl: string | null } | { error: string }> {
  if (typeof mediaId !== "string" || !mediaId.trim()) return { imageUrl: null };
  const media = await resolveApprovedMedia(userId, mediaId.trim(), "dish");
  if (!media) return { error: "That photo isn't available. Try another." };
  return { imageUrl: media.publicUrl };
}

async function poiOrMissing(id: string) {
  return prisma.poi.findUnique({
    where: { id },
    select: { id: true },
  });
}

/** GET /pois/:poiId/dishes?q= */
export async function listRestaurantDishesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const poiId = req.params.id;
    if (!poiId || Array.isArray(poiId)) {
      res.status(400).json({ error: "Restaurant id is required" });
      return;
    }
    const poi = await poiOrMissing(poiId);
    if (!poi) {
      res.status(404).json({ error: "POI not found" });
      return;
    }

    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const queryKey = query ? dishNameKey(query) : "";
    const dishes = await prisma.dish.findMany({ where: { poiId } });
    const matched = query
      ? dishes.filter((dish) => {
          if (queryKey && (dish.nameKey.includes(queryKey) || queryKey.includes(dish.nameKey))) {
            return true;
          }
          return dish.name.toLowerCase().includes(query.toLowerCase());
        })
      : dishes;
    const viewerId = (req as AuthenticatedRequest).userId;
    const ids = matched.map((dish) => dish.id);
    const [counts, mineRows] = await Promise.all([
      recommendationCounts(ids),
      ids.length === 0
        ? Promise.resolve([])
        : prisma.dishRecommend.findMany({
            where: { userId: viewerId, dishId: { in: ids } },
            select: { dishId: true },
          }),
    ]);
    const mine = new Set(mineRows.map((row) => row.dishId));
    matched.sort((a, b) => {
      const byCount = (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
      if (byCount !== 0) return byCount;
      const aTime = a.lastReportedAt?.getTime() ?? 0;
      const bTime = b.lastReportedAt?.getTime() ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return a.name.localeCompare(b.name);
    });
    res.json(
      matched.map((dish) => ({
        ...mapDish(dish, { recommendationCount: counts.get(dish.id) ?? 0 }),
        mine: mine.has(dish.id),
      })),
    );
  } catch (err) {
    next(err);
  }
}

/** POST /pois/:poiId/dishes */
export async function createRestaurantDishHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const poiId = req.params.id;
    const userId = (req as AuthenticatedRequest).userId;
    if (!poiId || Array.isArray(poiId)) {
      res.status(400).json({ error: "Restaurant id is required" });
      return;
    }
    const poi = await poiOrMissing(poiId);
    if (!poi) {
      res.status(404).json({ error: "POI not found" });
      return;
    }

    const body = req.body as {
      name?: unknown;
      category?: unknown;
      note?: unknown;
      mediaId?: unknown;
      confirm?: unknown;
    };
    const name = trimmed(body.name, NAME_MAX);
    if (!name) {
      res.status(400).json({ error: "Dish name is required" });
      return;
    }
    const nameKey = dishNameKey(name);
    if (!nameKey) {
      res.status(400).json({ error: "Dish name is required" });
      return;
    }
    const category = trimmed(body.category, CATEGORY_MAX);
    const note = trimmed(body.note, NOTE_MAX);
    const confirm = body.confirm === true;
    const photo = await dishPhotoUrl(userId, body.mediaId);
    if ("error" in photo) {
      res.status(400).json({ error: photo.error });
      return;
    }
    const imageUrl = photo.imageUrl;

    const existing = await prisma.dish.findMany({
      where: { poiId },
      select: { id: true, name: true, nameKey: true },
    });
    const exact = existing.find((dish) => dish.nameKey === nameKey);
    if (exact) {
      let dish = await prisma.dish.findUniqueOrThrow({ where: { id: exact.id } });
      if (!dish.imageUrl && imageUrl) {
        dish = await prisma.dish.update({
          where: { id: dish.id },
          data: { imageUrl },
        });
      }
      const counts = await recommendationCounts([dish.id]);
      res.json({
        created: false,
        dish: mapDish(dish, { recommendationCount: counts.get(dish.id) ?? 0 }),
        candidates: [mapDish(dish, { recommendationCount: counts.get(dish.id) ?? 0 })],
      });
      return;
    }

    const near = existing.filter((dish) => dishNamesNear(nameKey, dish.nameKey));
    if (!confirm && near.length > 0) {
      const rows = await prisma.dish.findMany({
        where: { id: { in: near.map((dish) => dish.id) } },
      });
      const counts = await recommendationCounts(rows.map((dish) => dish.id));
      res.json({
        created: false,
        candidates: rows.map((dish) =>
          mapDish(dish, { recommendationCount: counts.get(dish.id) ?? 0 }),
        ),
      });
      return;
    }

    try {
      const created = await prisma.dish.create({
        data: {
          poiId,
          name,
          nameKey,
          category,
          note,
          description: note,
          imageUrl,
          contributorId: userId,
          lastReportedAt: new Date(),
        },
      });
      res.status(201).json({
        created: true,
        dish: mapDish(created, { recommendationCount: 0 }),
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        const dish = await prisma.dish.findUnique({
          where: { poiId_nameKey: { poiId, nameKey } },
        });
        if (dish) {
          const withPhoto =
            !dish.imageUrl && imageUrl
              ? await prisma.dish.update({
                  where: { id: dish.id },
                  data: { imageUrl },
                })
              : dish;
          const counts = await recommendationCounts([withPhoto.id]);
          const mapped = mapDish(withPhoto, {
            recommendationCount: counts.get(withPhoto.id) ?? 0,
          });
          res.json({ created: false, dish: mapped, candidates: [mapped] });
          return;
        }
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
}

/** GET /dishes/:id */
export async function getDishHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = req.params.id;
    const viewerId = (req as AuthenticatedRequest).userId;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Dish id is required" });
      return;
    }
    const dish = await prisma.dish.findUnique({
      where: { id },
      include: {
        poi: {
          select: {
            id: true,
            name: true,
            address: true,
            imageUrl: true,
            communityId: true,
            ethnicities: true,
          },
        },
      },
    });
    if (!dish) {
      res.status(404).json({ error: "Dish not found" });
      return;
    }

    const [summary, photos, links] = await Promise.all([
      recommendSummary(dish.id, viewerId),
      listDishPhotos(dish.id, viewerId),
      prisma.journalDish.findMany({
        where: { dishId: dish.id },
        orderBy: { journal: { createdAt: "desc" } },
        take: MOMENT_LIMIT,
        select: {
          journal: {
            select: {
              id: true,
              note: true,
              createdAt: true,
              photoUrl: true,
              photoUrls: true,
              userId: true,
              user: {
                select: {
                  id: true,
                  displayName: true,
                  avatarUrl: true,
                  cultures: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const ethnicities = Array.isArray(dish.poi.ethnicities)
      ? dish.poi.ethnicities.slice(0, 2)
      : [];
    res.json({
      ...mapDish(dish, {
        recommendationCount: summary.total,
        poiName: dish.poi.name,
        communityId: dish.poi.communityId,
        ethnicities,
      }),
      restaurant: {
        id: dish.poi.id,
        name: dish.poi.name,
        address: dish.poi.address,
        imageUrl: dish.poi.imageUrl,
        communityId: dish.poi.communityId,
        ethnicities,
      },
      canEditPhoto: dish.contributorId != null && dish.contributorId === viewerId,
      photos,
      recommends: summary,
      moments: links.map(({ journal }) => ({
        id: journal.id,
        note: journal.note,
        createdAt: journal.createdAt.toISOString(),
        photoUrl: journal.photoUrl,
        photoUrls: journal.photoUrls,
        userId: journal.userId,
        author: {
          id: journal.user.id,
          displayName: journal.user.displayName,
          avatarUrl: journal.user.avatarUrl,
          cultures: journal.user.cultures ?? [],
        },
      })),
    });
  } catch (err) {
    next(err);
  }
}

async function setRecommendation(dishId: string, userId: string, active: boolean) {
  const dish = await prisma.dish.findUnique({ where: { id: dishId }, select: { id: true } });
  if (!dish) return null;
  if (active) {
    await prisma.dishRecommend.upsert({
      where: { userId_dishId: { userId, dishId } },
      create: { userId, dishId },
      update: {},
    });
  } else {
    await prisma.dishRecommend.deleteMany({ where: { userId, dishId } });
  }
  return recommendSummary(dishId, userId);
}

/** POST /dishes/:id/recommend */
export async function recommendDishHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = req.params.id;
    const userId = (req as AuthenticatedRequest).userId;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Dish id is required" });
      return;
    }
    const summary = await setRecommendation(id, userId, true);
    if (!summary) {
      res.status(404).json({ error: "Dish not found" });
      return;
    }
    res.json(summary);
  } catch (err) {
    next(err);
  }
}

/** DELETE /dishes/:id/recommend */
export async function unrecommendDishHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = req.params.id;
    const userId = (req as AuthenticatedRequest).userId;
    if (!id || Array.isArray(id)) {
      res.status(400).json({ error: "Dish id is required" });
      return;
    }
    const summary = await setRecommendation(id, userId, false);
    if (!summary) {
      res.status(404).json({ error: "Dish not found" });
      return;
    }
    res.json(summary);
  } catch (err) {
    next(err);
  }
}

export async function resolveJournalDishIds(
  poiId: string | null,
  raw: unknown,
): Promise<
  | { ok: true; ids: string[] }
  | { ok: false; status: number; error: string }
> {
  if (raw == null) return { ok: true, ids: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, status: 400, error: "dishIds must be a list" };
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "string") {
      return { ok: false, status: 400, error: "dishIds must be a list" };
    }
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) return { ok: true, ids: [] };
  if (!poiId) {
    return {
      ok: false,
      status: 400,
      error: "Choose a restaurant before tagging dishes",
    };
  }
  const dishes = await prisma.dish.findMany({
    where: { id: { in: ids }, poiId },
    select: { id: true },
  });
  if (dishes.length !== ids.length) {
    return {
      ok: false,
      status: 400,
      error: "A dish does not belong to this restaurant",
    };
  }
  return { ok: true, ids };
}

/**
 * The person who added the dish may change its photo.
 * An admin override can be added when an admin role exists.
 */
async function dishForPhotoEdit(dishId: string | undefined, userId: string) {
  if (!dishId) return { status: 400 as const, error: "Dish id is required" };
  const dish = await prisma.dish.findUnique({ where: { id: dishId } });
  if (!dish) return { status: 404 as const, error: "Dish not found" };
  if (!dish.contributorId || dish.contributorId !== userId) {
    return {
      status: 403 as const,
      error: "Only the person who added this dish can change its photo.",
    };
  }
  return { dish };
}

function photoEditBody(dish: Dish, viewerId: string) {
  return {
    ...mapDish(dish),
    canEditPhoto: dish.contributorId === viewerId,
  };
}

/** PUT /dishes/:id/photo  { mediaId } */
export async function replaceDishPhotoHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = Array.isArray(req.params.id) ? undefined : req.params.id;
    const userId = (req as AuthenticatedRequest).userId;
    const found = await dishForPhotoEdit(id, userId);
    if (!("dish" in found) || !found.dish) {
      res.status(found.status).json({ error: found.error });
      return;
    }
    const mediaId = (req.body as { mediaId?: unknown }).mediaId;
    const photo = await dishPhotoUrl(userId, mediaId);
    if ("error" in photo || !photo.imageUrl) {
      res.status(400).json({
        error: "error" in photo ? photo.error : "A photo is required.",
      });
      return;
    }
    const previous = found.dish.imageUrl;
    const updated = await prisma.dish.update({
      where: { id: found.dish.id },
      data: { imageUrl: photo.imageUrl },
    });
    if (previous && previous !== photo.imageUrl) {
      void deleteMediaPublicUrl(previous).catch(() => undefined);
    }
    res.json(photoEditBody(updated, userId));
  } catch (err) {
    next(err);
  }
}

/** DELETE /dishes/:id/photo */
export async function removeDishPhotoHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = Array.isArray(req.params.id) ? undefined : req.params.id;
    const userId = (req as AuthenticatedRequest).userId;
    const found = await dishForPhotoEdit(id, userId);
    if (!("dish" in found) || !found.dish) {
      res.status(found.status).json({ error: found.error });
      return;
    }
    const previous = found.dish.imageUrl;
    const updated = await prisma.dish.update({
      where: { id: found.dish.id },
      data: { imageUrl: null },
    });
    if (previous) {
      void deleteMediaPublicUrl(previous).catch(() => undefined);
    }
    res.json(photoEditBody(updated, userId));
  } catch (err) {
    next(err);
  }
}

function paramId(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

async function listDishPhotos(dishId: string, viewerId: string) {
  const rows = await prisma.dishPhoto.findMany({
    where: { dishId },
    orderBy: { createdAt: "asc" },
    select: { id: true, imageUrl: true, userId: true, createdAt: true },
  });
  return rows.map((row) => ({
    id: row.id,
    imageUrl: row.imageUrl,
    userId: row.userId,
    mine: row.userId === viewerId,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function galleryBody(dishId: string, viewerId: string) {
  const [dish, photos] = await Promise.all([
    prisma.dish.findUnique({
      where: { id: dishId },
      select: { imageUrl: true },
    }),
    listDishPhotos(dishId, viewerId),
  ]);
  return { imageUrl: dish?.imageUrl ?? null, photos };
}

/** POST /dishes/:id/photos  { mediaId } — anyone signed in. */
export async function addDishPhotoHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = paramId(req.params.id);
    const userId = (req as AuthenticatedRequest).userId;
    if (!id) {
      res.status(400).json({ error: "Dish id is required" });
      return;
    }
    const dish = await prisma.dish.findUnique({
      where: { id },
      select: { id: true, imageUrl: true },
    });
    if (!dish) {
      res.status(404).json({ error: "Dish not found" });
      return;
    }
    const mediaId = (req.body as { mediaId?: unknown }).mediaId;
    const photo = await dishPhotoUrl(userId, mediaId);
    if ("error" in photo || !photo.imageUrl || typeof mediaId !== "string") {
      res.status(400).json({
        error: "error" in photo ? photo.error : "A photo is required.",
      });
      return;
    }
    const count = await prisma.dishPhoto.count({ where: { dishId: dish.id } });
    if (count >= GALLERY_LIMIT) {
      res.status(400).json({ error: "This dish already has plenty of photos." });
      return;
    }
    try {
      await prisma.dishPhoto.create({
        data: {
          dishId: dish.id,
          userId,
          mediaId: mediaId.trim(),
          imageUrl: photo.imageUrl,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        res.json(await galleryBody(dish.id, userId));
        return;
      }
      throw err;
    }
    if (!dish.imageUrl) {
      await prisma.dish.update({
        where: { id: dish.id },
        data: { imageUrl: photo.imageUrl },
      });
    }
    res.json(await galleryBody(dish.id, userId));
  } catch (err) {
    next(err);
  }
}

/** DELETE /dishes/:id/photos/:photoId — only the person who added it. */
export async function deleteDishPhotoHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = paramId(req.params.id);
    const photoId = paramId(req.params.photoId);
    const userId = (req as AuthenticatedRequest).userId;
    if (!id || !photoId) {
      res.status(400).json({ error: "Dish id is required" });
      return;
    }
    const photo = await prisma.dishPhoto.findFirst({
      where: { id: photoId, dishId: id },
    });
    if (!photo) {
      res.status(404).json({ error: "Photo not found" });
      return;
    }
    if (photo.userId !== userId) {
      res.status(403).json({ error: "You can only remove a photo you added." });
      return;
    }
    await prisma.dishPhoto.delete({ where: { id: photo.id } });
    const dish = await prisma.dish.findUnique({
      where: { id },
      select: { imageUrl: true },
    });
    if (dish?.imageUrl === photo.imageUrl) {
      const nextPhoto = await prisma.dishPhoto.findFirst({
        where: { dishId: id },
        orderBy: { createdAt: "asc" },
        select: { imageUrl: true },
      });
      await prisma.dish.update({
        where: { id },
        data: { imageUrl: nextPhoto?.imageUrl ?? null },
      });
    }
    const stillUsed = await prisma.dishPhoto.count({
      where: { imageUrl: photo.imageUrl },
    });
    const cover = await prisma.dish.findUnique({
      where: { id },
      select: { imageUrl: true },
    });
    if (stillUsed === 0 && cover?.imageUrl !== photo.imageUrl) {
      void deleteMediaPublicUrl(photo.imageUrl).catch(() => undefined);
    }
    res.json(await galleryBody(id, userId));
  } catch (err) {
    next(err);
  }
}

export async function replaceJournalDishes(
  journalId: string,
  dishIds: string[],
): Promise<void> {
  await prisma.journalDish.deleteMany({ where: { journalId } });
  if (dishIds.length === 0) return;
  await prisma.journalDish.createMany({
    data: dishIds.map((dishId, position) => ({
      journalId,
      dishId,
      position,
    })),
  });
  await prisma.dish.updateMany({
    where: { id: { in: dishIds } },
    data: { lastReportedAt: new Date() },
  });
}
