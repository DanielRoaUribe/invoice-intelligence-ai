-- AlterEnum
ALTER TYPE "EtlRunStatus" ADD VALUE 'VALIDATED';
ALTER TYPE "EtlRunStatus" ADD VALUE 'IMPORTING';

-- AlterTable
ALTER TABLE "EtlRun" ADD COLUMN "runId" VARCHAR(100);

-- CreateIndex
CREATE UNIQUE INDEX "EtlRun_runId_key" ON "EtlRun"("runId");
