-- CreateEnum
CREATE TYPE "GatheringVisibility" AS ENUM ('public', 'invite_only');

-- CreateEnum
CREATE TYPE "GatheringStatus" AS ENUM ('published', 'cancelled');

-- CreateEnum
CREATE TYPE "GatheringParticipantState" AS ENUM ('going', 'invited', 'removed');

-- CreateTable
CREATE TABLE "Gathering" (
    "id" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "coverPhotoUrl" TEXT,
    "poiId" TEXT,
    "communityId" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "timezone" TEXT NOT NULL,
    "capacity" INTEGER,
    "visibility" "GatheringVisibility" NOT NULL DEFAULT 'public',
    "status" "GatheringStatus" NOT NULL DEFAULT 'published',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Gathering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringParticipant" (
    "gatheringId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "state" "GatheringParticipantState" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GatheringParticipant_pkey" PRIMARY KEY ("gatheringId","userId")
);

-- CreateIndex
CREATE INDEX "Gathering_hostId_startsAt_idx" ON "Gathering"("hostId", "startsAt");

-- CreateIndex
CREATE INDEX "Gathering_poiId_startsAt_idx" ON "Gathering"("poiId", "startsAt");

-- CreateIndex
CREATE INDEX "Gathering_communityId_startsAt_idx" ON "Gathering"("communityId", "startsAt");

-- CreateIndex
CREATE INDEX "Gathering_status_visibility_startsAt_idx" ON "Gathering"("status", "visibility", "startsAt");

-- CreateIndex
CREATE INDEX "GatheringParticipant_userId_state_idx" ON "GatheringParticipant"("userId", "state");

-- CreateIndex
CREATE INDEX "GatheringParticipant_gatheringId_state_idx" ON "GatheringParticipant"("gatheringId", "state");

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_poiId_fkey" FOREIGN KEY ("poiId") REFERENCES "Poi"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringParticipant" ADD CONSTRAINT "GatheringParticipant_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "Gathering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringParticipant" ADD CONSTRAINT "GatheringParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "gatheringId" TEXT;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "Gathering"("id") ON DELETE CASCADE ON UPDATE CASCADE;
