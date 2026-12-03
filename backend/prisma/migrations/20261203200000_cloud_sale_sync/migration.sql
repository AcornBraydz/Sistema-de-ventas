ALTER TABLE "Invoice" ADD COLUMN "syncId" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "syncedAt" DATETIME;
ALTER TABLE "Invoice" ADD COLUMN "updatedAt" DATETIME NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';
CREATE UNIQUE INDEX "Invoice_syncId_key" ON "Invoice"("syncId");
CREATE INDEX "Invoice_syncedAt_createdAt_idx" ON "Invoice"("syncedAt", "createdAt");
