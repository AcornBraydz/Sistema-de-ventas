-- AlterTable ShopSettings for Mercado Pago Point Smart 2
ALTER TABLE "ShopSettings" ADD COLUMN "mpAccessTokenEnc" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "mpWebhookSecretEnc" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "mpDeviceId" TEXT;

-- AlterTable Invoice for Point Smart 2 lifecycle & payment details
ALTER TABLE "Invoice" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'completed';
ALTER TABLE "Invoice" ADD COLUMN "paymentDetails" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "mpOrderId" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "mpPaymentId" TEXT;

-- AlterTable Branch for per-branch Point Smart 2 device_id
ALTER TABLE "Branch" ADD COLUMN "mpDeviceId" TEXT;

CREATE INDEX "Invoice_status_idx" ON "Invoice"("status");
CREATE INDEX "Invoice_mpOrderId_idx" ON "Invoice"("mpOrderId");
