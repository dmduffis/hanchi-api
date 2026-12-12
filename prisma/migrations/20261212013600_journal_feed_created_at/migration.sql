-- Feed lists posts newest-first.
CREATE INDEX "JournalEntry_createdAt_idx" ON "JournalEntry"("createdAt");
