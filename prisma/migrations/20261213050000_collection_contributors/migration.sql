-- CreateTable
CREATE TABLE "CollectionContributor" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CollectionContributor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CollectionContributor_userId_idx" ON "CollectionContributor"("userId");

-- CreateIndex
CREATE INDEX "CollectionContributor_collectionId_idx" ON "CollectionContributor"("collectionId");

-- CreateIndex
CREATE UNIQUE INDEX "CollectionContributor_collectionId_userId_key" ON "CollectionContributor"("collectionId", "userId");

-- AddForeignKey
ALTER TABLE "CollectionContributor" ADD CONSTRAINT "CollectionContributor_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollectionContributor" ADD CONSTRAINT "CollectionContributor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
