-- Photos anyone can add for a dish, separate from the single cover image.
CREATE TABLE "DishPhoto" (
    "id" TEXT NOT NULL,
    "dishId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DishPhoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DishPhoto_dishId_mediaId_key" ON "DishPhoto"("dishId", "mediaId");
CREATE INDEX "DishPhoto_dishId_createdAt_idx" ON "DishPhoto"("dishId", "createdAt");
CREATE INDEX "DishPhoto_userId_idx" ON "DishPhoto"("userId");

ALTER TABLE "DishPhoto" ADD CONSTRAINT "DishPhoto_dishId_fkey" FOREIGN KEY ("dishId") REFERENCES "Dish"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DishPhoto" ADD CONSTRAINT "DishPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
