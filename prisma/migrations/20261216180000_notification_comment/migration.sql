-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "commentId" TEXT;

-- CreateIndex
CREATE INDEX "Notification_commentId_idx" ON "Notification"("commentId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "MomentComment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
