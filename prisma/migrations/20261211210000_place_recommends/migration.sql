-- CreateTable
CREATE TABLE "PlaceRecommend" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "poiId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaceRecommend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlaceRecommend_userId_poiId_key" ON "PlaceRecommend"("userId", "poiId");

-- CreateIndex
CREATE INDEX "PlaceRecommend_poiId_createdAt_idx" ON "PlaceRecommend"("poiId", "createdAt");

-- AddForeignKey
ALTER TABLE "PlaceRecommend" ADD CONSTRAINT "PlaceRecommend_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlaceRecommend" ADD CONSTRAINT "PlaceRecommend_poiId_fkey" FOREIGN KEY ("poiId") REFERENCES "Poi"("id") ON DELETE CASCADE ON UPDATE CASCADE;
