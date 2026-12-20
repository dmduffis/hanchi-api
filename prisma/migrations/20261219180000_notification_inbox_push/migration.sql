-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "actorCount" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Notification" ADD COLUMN "latestAt" TIMESTAMP(3);
ALTER TABLE "Notification" ADD COLUMN "groupKey" TEXT;

UPDATE "Notification" SET "latestAt" = "createdAt" WHERE "latestAt" IS NULL;

ALTER TABLE "Notification" ALTER COLUMN "latestAt" SET NOT NULL;
ALTER TABLE "Notification" ALTER COLUMN "latestAt" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "NotificationGroupActor" (
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationGroupActor_pkey" PRIMARY KEY ("notificationId","userId")
);

INSERT INTO "NotificationGroupActor" ("notificationId", "userId", "createdAt")
SELECT "id", "actorId", "createdAt" FROM "Notification";

-- CreateTable
CREATE TABLE "DeviceRegistration" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeviceRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "userId" TEXT NOT NULL,
    "socialPush" BOOLEAN NOT NULL DEFAULT true,
    "gatheringsPush" BOOLEAN NOT NULL DEFAULT true,
    "likesPush" BOOLEAN NOT NULL DEFAULT false,
    "followsPush" BOOLEAN NOT NULL DEFAULT false,
    "rsvpPush" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "GatheringReminderJob" (
    "id" TEXT NOT NULL,
    "gatheringId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "offsetMinutes" INTEGER NOT NULL,
    "scheduleStartsAt" TIMESTAMP(3) NOT NULL,
    "fireAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringReminderJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'push',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notification_userId_latestAt_idx" ON "Notification"("userId", "latestAt");

-- CreateIndex
CREATE INDEX "Notification_userId_groupKey_readAt_idx" ON "Notification"("userId", "groupKey", "readAt");

-- CreateIndex
CREATE INDEX "NotificationGroupActor_userId_idx" ON "NotificationGroupActor"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceRegistration_token_key" ON "DeviceRegistration"("token");

-- CreateIndex
CREATE INDEX "DeviceRegistration_userId_revokedAt_idx" ON "DeviceRegistration"("userId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringReminderJob_gatheringId_userId_offsetMinutes_scheduleStartsAt_key" ON "GatheringReminderJob"("gatheringId", "userId", "offsetMinutes", "scheduleStartsAt");

-- CreateIndex
CREATE INDEX "GatheringReminderJob_status_fireAt_idx" ON "GatheringReminderJob"("status", "fireAt");

-- CreateIndex
CREATE INDEX "GatheringReminderJob_userId_idx" ON "GatheringReminderJob"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_idempotencyKey_key" ON "NotificationDelivery"("idempotencyKey");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_updatedAt_idx" ON "NotificationDelivery"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_userId_idx" ON "NotificationDelivery"("userId");

-- AddForeignKey
ALTER TABLE "NotificationGroupActor" ADD CONSTRAINT "NotificationGroupActor_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationGroupActor" ADD CONSTRAINT "NotificationGroupActor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceRegistration" ADD CONSTRAINT "DeviceRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringReminderJob" ADD CONSTRAINT "GatheringReminderJob_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "Gathering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringReminderJob" ADD CONSTRAINT "GatheringReminderJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
