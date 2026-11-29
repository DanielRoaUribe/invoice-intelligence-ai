-- Three-way matching evidence, tolerance policies and discrepancy resolution
-- tracking. Additive only.

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('MATCHED', 'PARTIALLY_MATCHED', 'DISCREPANCY', 'NEEDS_REVIEW');

-- AlterTable
ALTER TABLE "Reconciliation" ADD COLUMN     "engineVersion" VARCHAR(20),
ADD COLUMN     "matchStatus" "MatchStatus",
ADD COLUMN     "runById" VARCHAR(255),
ADD COLUMN     "tolerancePolicyId" TEXT;

-- AlterTable
ALTER TABLE "Discrepancy" ADD COLUMN     "code" VARCHAR(64),
ADD COLUMN     "resolvedById" VARCHAR(255);

-- CreateTable
CREATE TABLE "TolerancePolicy" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "version" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "currencyCode" CHAR(3),
    "vendorId" TEXT,
    "pricePercent" DECIMAL(9,6) NOT NULL DEFAULT 0,
    "priceAbsolute" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "quantityPercent" DECIMAL(9,6) NOT NULL DEFAULT 0,
    "quantityAbsolute" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "taxAbsolute" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "totalAbsolute" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "createdById" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TolerancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationLine" (
    "id" TEXT NOT NULL,
    "reconciliationId" TEXT NOT NULL,
    "invoiceItemId" VARCHAR(255),
    "purchaseOrderItemId" VARCHAR(255),
    "lineNumber" INTEGER NOT NULL,
    "identificationMethod" VARCHAR(30) NOT NULL,
    "lineStatus" VARCHAR(30) NOT NULL,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationGoodsReceipt" (
    "reconciliationId" TEXT NOT NULL,
    "goodsReceiptId" TEXT NOT NULL,

    CONSTRAINT "ReconciliationGoodsReceipt_pkey" PRIMARY KEY ("reconciliationId","goodsReceiptId")
);

-- CreateIndex
CREATE INDEX "TolerancePolicy_isActive_currencyCode_vendorId_idx" ON "TolerancePolicy"("isActive", "currencyCode", "vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "tolerance_policy_name_version_key" ON "TolerancePolicy"("name", "version");

-- CreateIndex
CREATE INDEX "ReconciliationLine_purchaseOrderItemId_idx" ON "ReconciliationLine"("purchaseOrderItemId");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_line_number_key" ON "ReconciliationLine"("reconciliationId", "lineNumber");

-- CreateIndex
CREATE INDEX "ReconciliationGoodsReceipt_goodsReceiptId_idx" ON "ReconciliationGoodsReceipt"("goodsReceiptId");

-- AddForeignKey
ALTER TABLE "Reconciliation" ADD CONSTRAINT "Reconciliation_tolerancePolicyId_fkey" FOREIGN KEY ("tolerancePolicyId") REFERENCES "TolerancePolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationLine" ADD CONSTRAINT "ReconciliationLine_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "Reconciliation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationGoodsReceipt" ADD CONSTRAINT "ReconciliationGoodsReceipt_reconciliationId_fkey" FOREIGN KEY ("reconciliationId") REFERENCES "Reconciliation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationGoodsReceipt" ADD CONSTRAINT "ReconciliationGoodsReceipt_goodsReceiptId_fkey" FOREIGN KEY ("goodsReceiptId") REFERENCES "GoodsReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Constraints
-- ---------------------------------------------------------------------------

ALTER TABLE "TolerancePolicy" ADD CONSTRAINT "TolerancePolicy_non_negative_check"
  CHECK ("pricePercent" >= 0 AND "priceAbsolute" >= 0
     AND "quantityPercent" >= 0 AND "quantityAbsolute" >= 0
     AND "taxAbsolute" >= 0 AND "totalAbsolute" >= 0
     AND "version" >= 1);

-- ---------------------------------------------------------------------------
-- Seed and backfill
-- ---------------------------------------------------------------------------

-- DEFAULT v1 uses zero tolerance everywhere, reproducing the behaviour that
-- existed before tolerances were introduced. No tolerance is assumed.
INSERT INTO "TolerancePolicy" ("id", "name", "version", "isActive")
VALUES ('tolerance-policy-default-v1', 'DEFAULT', 1, true)
ON CONFLICT DO NOTHING;

-- Historical reconciliations keep their status; the new match status is a
-- direct mapping and the engine version marks them as produced before v2.
UPDATE "Reconciliation"
   SET "matchStatus" = CASE "status"
         WHEN 'MATCHED' THEN 'MATCHED'::"MatchStatus"
         WHEN 'DISCREPANCY' THEN 'DISCREPANCY'::"MatchStatus"
         WHEN 'REVIEW_REQUIRED' THEN 'NEEDS_REVIEW'::"MatchStatus"
       END,
       "engineVersion" = 'legacy'
 WHERE "status" <> 'PENDING';

-- Receipts used by historical reconciliations: the primary receipt column and
-- the list the previous engine stored in `details.goodsReceiptIds`.
INSERT INTO "ReconciliationGoodsReceipt" ("reconciliationId", "goodsReceiptId")
SELECT r."id", r."goodsReceiptId" FROM "Reconciliation" r
 WHERE r."goodsReceiptId" IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO "ReconciliationGoodsReceipt" ("reconciliationId", "goodsReceiptId")
SELECT r."id", e."value"
  FROM "Reconciliation" r,
       LATERAL jsonb_array_elements_text(r."details" -> 'goodsReceiptIds') AS e("value")
 WHERE jsonb_typeof(r."details" -> 'goodsReceiptIds') = 'array'
   AND EXISTS (SELECT 1 FROM "GoodsReceipt" g WHERE g."id" = e."value")
ON CONFLICT DO NOTHING;

-- Finding code, for filtering without parsing JSON.
UPDATE "Discrepancy" SET "code" = LEFT("details" ->> 'code', 64)
 WHERE "details" ->> 'code' IS NOT NULL;

-- Preserve manual analyst decisions: a discrepancy closed by a person has a
-- DISCREPANCY_REVIEWED audit entry. Those must never be reopened by the
-- engine, while discrepancies closed by the engine (resolvedById NULL) may be.
UPDATE "Discrepancy" d
   SET "resolvedById" = a."actorId"
  FROM (
        SELECT DISTINCT ON ("entityId") "entityId", "actorId"
          FROM "AuditLog"
         WHERE "action" = 'DISCREPANCY_REVIEWED'
           AND "entityType" = 'Discrepancy'
           AND "actorId" IS NOT NULL
         ORDER BY "entityId", "createdAt" DESC
       ) a
 WHERE a."entityId" = d."id"
   AND d."status" IN ('RESOLVED', 'FALSE_POSITIVE');
