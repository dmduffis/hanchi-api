-- CreateTable
CREATE TABLE "JournalTag" (
    "journalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalTag_pkey" PRIMARY KEY ("journalId","userId")
);

-- CreateIndex
CREATE INDEX "JournalTag_userId_idx" ON "JournalTag"("userId");

-- CreateIndex
CREATE INDEX "JournalTag_journalId_position_idx" ON "JournalTag"("journalId", "position");

-- AddForeignKey
ALTER TABLE "JournalTag" ADD CONSTRAINT "JournalTag_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalTag" ADD CONSTRAINT "JournalTag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
