-- Procurement management: record origin, purchase-order totals and receipt
-- balances, receipt rejection tracking and invoice tax traceability.
--
-- Additive only. Nothing is dropped or rewritten except derived columns that
-- are introduced here. Existing invoice `taxAmount` and `lineTotal` values are
-- intentionally NOT modified; see docs/procurement-backend.md.

-- CreateEnum
CREATE TYPE "RecordOrigin" AS ENUM ('ETL_IMPORTED', 'APP_CREATED');

-- CreateEnum
CREATE TYPE "TaxResolutionStatus" AS ENUM ('CONSISTENT', 'NEEDS_REVIEW');

-- CreateEnum
CREATE TYPE "LineTaxSource" AS ENUM ('EXTRACTED_LINE', 'DERIVED_FROM_RATE', 'ALLOCATED_DECLARED_RATE', 'ZERO_DECLARED', 'UNRESOLVED');

-- AlterEnum (the new value is not referenced anywhere in this migration)
ALTER TYPE "GoodsReceiptStatus" ADD VALUE 'REVERSED';

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "cancellationReason" VARCHAR(500),
ADD COLUMN     "cancelledAt" TIMESTAMPTZ(6),
ADD COLUMN     "closeReason" VARCHAR(500),
ADD COLUMN     "closedAt" TIMESTAMPTZ(6),
ADD COLUMN     "createdById" VARCHAR(255),
ADD COLUMN     "issuedAt" TIMESTAMPTZ(6),
ADD COLUMN     "notes" VARCHAR(2000),
ADD COLUMN     "origin" "RecordOrigin" NOT NULL DEFAULT 'ETL_IMPORTED',
ADD COLUMN     "subtotal" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "totalAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "PurchaseOrderItem" ADD COLUMN     "lineSubtotal" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "lineTotal" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "productCode" VARCHAR(64),
ADD COLUMN     "taxAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "taxRate" DECIMAL(9,6);

-- AlterTable
ALTER TABLE "GoodsReceipt" ADD COLUMN     "notes" VARCHAR(2000),
ADD COLUMN     "origin" "RecordOrigin" NOT NULL DEFAULT 'ETL_IMPORTED',
ADD COLUMN     "receivedById" VARCHAR(255),
ADD COLUMN     "reversalReason" VARCHAR(500),
ADD COLUMN     "reversedAt" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "GoodsReceiptItem" ADD COLUMN     "notes" VARCHAR(500),
ADD COLUMN     "quantityRejected" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "taxResolutionDetails" JSONB,
ADD COLUMN     "taxResolutionMethod" VARCHAR(40),
ADD COLUMN     "taxResolutionStatus" "TaxResolutionStatus" NOT NULL DEFAULT 'CONSISTENT';

-- AlterTable
ALTER TABLE "InvoiceItem" ADD COLUMN     "netAmount" DECIMAL(19,4),
ADD COLUMN     "originalTaxAmount" DECIMAL(19,4),
ADD COLUMN     "productCode" VARCHAR(64),
ADD COLUMN     "taxRate" DECIMAL(9,6),
ADD COLUMN     "taxSource" "LineTaxSource";

-- CreateTable
CREATE TABLE "PurchaseOrderItemBalance" (
    "purchaseOrderItemId" TEXT NOT NULL,
    "quantityReceived" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "quantityRejected" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PurchaseOrderItemBalance_pkey" PRIMARY KEY ("purchaseOrderItemId")
);

-- CreateIndex
CREATE INDEX "InvoiceItem_productCode_idx" ON "InvoiceItem"("productCode");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_purchaseOrderId_productCode_idx" ON "PurchaseOrderItem"("purchaseOrderId", "productCode");

-- AddForeignKey
ALTER TABLE "PurchaseOrderItemBalance" ADD CONSTRAINT "PurchaseOrderItemBalance_purchaseOrderItemId_fkey" FOREIGN KEY ("purchaseOrderItemId") REFERENCES "PurchaseOrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Backfill (existing rows are only given values for the NEW columns)
-- ---------------------------------------------------------------------------

-- Origin: ETL rows always carry an externalId. Any row without one (hand-made
-- or document-derived rows, whatever their sourceSystem label) is APP_CREATED;
-- the origin/externalId CHECK below requires exactly this pairing.
UPDATE "PurchaseOrder" SET "origin" = 'APP_CREATED'
 WHERE "externalId" IS NULL;
UPDATE "GoodsReceipt" SET "origin" = 'APP_CREATED'
 WHERE "externalId" IS NULL;

-- Purchase-order line totals. The ETL carries no tax information, so existing
-- lines have an unknown (NULL) tax rate and zero tax.
UPDATE "PurchaseOrderItem"
   SET "lineSubtotal" = ROUND("quantity" * "unitPrice", 4),
       "lineTotal" = ROUND("quantity" * "unitPrice", 4),
       "taxAmount" = 0;

UPDATE "PurchaseOrder" po
   SET "subtotal" = s."subtotal",
       "totalAmount" = s."subtotal",
       "taxAmount" = 0
  FROM (
        SELECT "purchaseOrderId", SUM("lineSubtotal") AS "subtotal"
          FROM "PurchaseOrderItem"
         GROUP BY "purchaseOrderId"
       ) s
 WHERE s."purchaseOrderId" = po."id";

-- Receipt balances: only RECEIVED receipts count. One row per order line.
INSERT INTO "PurchaseOrderItemBalance"
       ("purchaseOrderItemId", "quantityReceived", "quantityRejected", "updatedAt")
SELECT poi."id",
       COALESCE(SUM(gri."quantityReceived") FILTER (WHERE gr."status" = 'RECEIVED'), 0),
       COALESCE(SUM(gri."quantityRejected") FILTER (WHERE gr."status" = 'RECEIVED'), 0),
       CURRENT_TIMESTAMP
  FROM "PurchaseOrderItem" poi
  LEFT JOIN "GoodsReceiptItem" gri ON gri."purchaseOrderItemId" = poi."id"
  LEFT JOIN "GoodsReceipt" gr ON gr."id" = gri."goodsReceiptId"
 GROUP BY poi."id";

-- Invoice lines: net amount is always quantity x unit price. ETL invoices
-- already carry per-line tax; document invoices only have header tax, so their
-- tax stays unresolved (and the invoice goes to review) when the header tax is
-- positive. `taxAmount` and `lineTotal` are NOT touched.
UPDATE "InvoiceItem" SET "netAmount" = ROUND("quantity" * "unitPrice", 4);

UPDATE "InvoiceItem" ii
   SET "taxSource" = 'EXTRACTED_LINE', "originalTaxAmount" = ii."taxAmount"
  FROM "Invoice" i
 WHERE i."id" = ii."invoiceId" AND i."sourceSystem" <> 'DOCUMENT_UPLOAD';

UPDATE "InvoiceItem" ii
   SET "taxSource" = CASE WHEN i."taxAmount" = 0
                          THEN 'ZERO_DECLARED'::"LineTaxSource"
                          ELSE 'UNRESOLVED'::"LineTaxSource" END
  FROM "Invoice" i
 WHERE i."id" = ii."invoiceId" AND i."sourceSystem" = 'DOCUMENT_UPLOAD';

UPDATE "Invoice" i
   SET "taxResolutionStatus" = 'NEEDS_REVIEW', "taxResolutionMethod" = 'UNRESOLVED'
 WHERE i."sourceSystem" = 'DOCUMENT_UPLOAD'
   AND i."taxAmount" > 0
   AND (SELECT COALESCE(SUM(ii."taxAmount"), 0) FROM "InvoiceItem" ii
         WHERE ii."invoiceId" = i."id") = 0;

-- ---------------------------------------------------------------------------
-- Constraints (added after the backfill so existing data is already valid)
-- ---------------------------------------------------------------------------

ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_origin_external_id_check"
  CHECK (("origin" = 'APP_CREATED' AND "externalId" IS NULL)
      OR ("origin" = 'ETL_IMPORTED' AND "externalId" IS NOT NULL));
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_origin_external_id_check"
  CHECK (("origin" = 'APP_CREATED' AND "externalId" IS NULL)
      OR ("origin" = 'ETL_IMPORTED' AND "externalId" IS NOT NULL));
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_version_check"
  CHECK ("version" >= 1);
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_amounts_check"
  CHECK ("subtotal" >= 0 AND "taxAmount" >= 0 AND "totalAmount" >= 0);
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_tax_rate_check"
  CHECK ("taxRate" IS NULL OR ("taxRate" >= 0 AND "taxRate" <= 100));
ALTER TABLE "GoodsReceiptItem" ADD CONSTRAINT "GoodsReceiptItem_quantityRejected_check"
  CHECK ("quantityRejected" >= 0);
ALTER TABLE "PurchaseOrderItemBalance" ADD CONSTRAINT "PurchaseOrderItemBalance_quantities_check"
  CHECK ("quantityReceived" >= 0 AND "quantityRejected" >= 0);
