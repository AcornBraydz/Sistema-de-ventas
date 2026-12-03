-- AlterTable ShopSettings for Facturapi / CFDI 4.0 self-billing
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "facturapiApiKeyEnc" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "facturapiTestMode" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiDefaultProductKey" TEXT NOT NULL DEFAULT '50192100';
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiDefaultUnitKey" TEXT NOT NULL DEFAULT 'H87';
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiSeries" TEXT NOT NULL DEFAULT 'F';
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiTaxIncluded" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiDefaultTaxRate" REAL NOT NULL DEFAULT 0;
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiPortalUrl" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "cfdiDaysLimit" INTEGER NOT NULL DEFAULT 30;

-- AlterTable Invoice for unique ticket billingCode & Facturapi CFDI snapshot
ALTER TABLE "Invoice" ADD COLUMN "billingCode" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiId" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiUuid" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiStatus" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiFolio" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiCustomerRfc" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiCustomerName" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiUse" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cfdiIssuedAt" DATETIME;

CREATE UNIQUE INDEX "Invoice_billingCode_key" ON "Invoice"("billingCode");
