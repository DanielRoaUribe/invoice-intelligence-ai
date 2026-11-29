CREATE TYPE "InvoiceDocumentFormat" AS ENUM ('PDF', 'XML');

CREATE TYPE "InvoiceDocumentStatus" AS ENUM (
    'UPLOADED',
    'PROCESSING',
    'NEEDS_REVIEW',
    'READY',
    'CONFIRMED',
    'FAILED'
);

CREATE TABLE "InvoiceDocument" (
    "id" TEXT NOT NULL,
    "uploaderId" TEXT,
    "originalFileName" VARCHAR(255) NOT NULL,
    "format" "InvoiceDocumentFormat" NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "storageKey" VARCHAR(255) NOT NULL,
    "status" "InvoiceDocumentStatus" NOT NULL DEFAULT 'UPLOADED',
    "extractedData" JSONB,
    "reviewedData" JSONB,
    "warnings" JSONB,
    "failureCode" VARCHAR(100),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "InvoiceDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InvoiceDocument_sha256_key"
    ON "InvoiceDocument"("sha256");

CREATE UNIQUE INDEX "InvoiceDocument_storageKey_key"
    ON "InvoiceDocument"("storageKey");

CREATE UNIQUE INDEX "InvoiceDocument_invoiceId_key"
    ON "InvoiceDocument"("invoiceId");

CREATE INDEX "InvoiceDocument_status_createdAt_idx"
    ON "InvoiceDocument"("status", "createdAt");

CREATE INDEX "InvoiceDocument_uploaderId_createdAt_idx"
    ON "InvoiceDocument"("uploaderId", "createdAt");

ALTER TABLE "InvoiceDocument"
    ADD CONSTRAINT "InvoiceDocument_uploaderId_fkey"
    FOREIGN KEY ("uploaderId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "InvoiceDocument"
    ADD CONSTRAINT "InvoiceDocument_invoiceId_fkey"
    FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
