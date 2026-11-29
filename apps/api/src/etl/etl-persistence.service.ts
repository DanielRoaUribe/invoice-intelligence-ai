import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  GoodsReceiptStatus,
  InvoiceStatus,
  PurchaseOrderStatus,
} from '../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockPurchaseOrders } from '../common/locks.js';
import { rebuildPurchaseOrderBalances } from '../purchase-orders/balances/purchase-order-balance.js';
import {
  calculateLineAmounts,
  calculateTotals,
} from '../purchase-orders/domain/purchase-order-totals.js';
import { ETL_CONTRACT_VERSION, ETL_SOURCE_SYSTEM } from './etl-contract.js';
import type {
  EtlCsvRecord,
  ValidatedEtlBundle,
} from './etl-bundle.validator.js';

type Transaction = Prisma.TransactionClient;
type PurchaseOrderWithItems = Prisma.PurchaseOrderGetPayload<{
  include: { items: true };
}>;
type InvoiceWithItems = Prisma.InvoiceGetPayload<{ include: { items: true } }>;
type GoodsReceiptWithItems = Prisma.GoodsReceiptGetPayload<{
  include: { items: true };
}>;
type CountName =
  | 'vendors'
  | 'purchaseOrders'
  | 'purchaseOrderItems'
  | 'invoices'
  | 'invoiceItems'
  | 'goodsReceipts'
  | 'goodsReceiptItems';

interface EntityCounts {
  created: number;
  unchanged: number;
}

interface PersistenceCounts {
  vendors: EntityCounts;
  purchaseOrders: EntityCounts;
  purchaseOrderItems: EntityCounts;
  invoices: EntityCounts;
  invoiceItems: EntityCounts;
  goodsReceipts: EntityCounts;
  goodsReceiptItems: EntityCounts;
}

export interface EtlImportResponse {
  runId: string;
  etlRunId: string;
  status: 'SUCCEEDED';
  persistence: 'COMPLETED';
  idempotent: boolean;
  contractVersion: string;
  inputFingerprint: string;
  recordsRead: number;
  recordsProcessed: number;
  recordsWritten: number;
  recordsCreated: number;
  recordsUnchanged: number;
  conflicts: number;
  counts: PersistenceCounts;
  completedAt: string;
}

type JsonRecord = Record<string, Prisma.JsonValue>;

interface OrderReference {
  id: string;
  vendorId: string;
  orderNumber: string;
  itemsByLineNumber: Map<number, string>;
}

const invoiceStatuses: Record<string, InvoiceStatus> = {
  RECEIVED: InvoiceStatus.RECEIVED,
  UNDER_REVIEW: InvoiceStatus.UNDER_REVIEW,
  APPROVED: InvoiceStatus.APPROVED,
  REJECTED: InvoiceStatus.REJECTED,
  PAID: InvoiceStatus.PAID,
};

const purchaseOrderStatuses: Record<string, PurchaseOrderStatus> = {
  DRAFT: PurchaseOrderStatus.DRAFT,
  OPEN: PurchaseOrderStatus.OPEN,
  PARTIALLY_RECEIVED: PurchaseOrderStatus.PARTIALLY_RECEIVED,
  CLOSED: PurchaseOrderStatus.CLOSED,
  CANCELLED: PurchaseOrderStatus.CANCELLED,
};

const goodsReceiptStatuses: Record<string, GoodsReceiptStatus> = {
  DRAFT: GoodsReceiptStatus.DRAFT,
  RECEIVED: GoodsReceiptStatus.RECEIVED,
  REJECTED: GoodsReceiptStatus.REJECTED,
};

function emptyCounts(): PersistenceCounts {
  return {
    vendors: { created: 0, unchanged: 0 },
    purchaseOrders: { created: 0, unchanged: 0 },
    purchaseOrderItems: { created: 0, unchanged: 0 },
    invoices: { created: 0, unchanged: 0 },
    invoiceItems: { created: 0, unchanged: 0 },
    goodsReceipts: { created: 0, unchanged: 0 },
    goodsReceiptItems: { created: 0, unchanged: 0 },
  };
}

function countCreated(counts: PersistenceCounts): number {
  return Object.values(counts).reduce(
    (total, entity) => total + entity.created,
    0,
  );
}

function countUnchanged(counts: PersistenceCounts): number {
  return Object.values(counts).reduce(
    (total, entity) => total + entity.unchanged,
    0,
  );
}

function countProcessed(bundle: ValidatedEtlBundle): number {
  return Object.values(bundle.outputCounts).reduce(
    (total, count) => total + count,
    0,
  );
}

function increment(
  counts: PersistenceCounts,
  entity: CountName,
  outcome: 'created' | 'unchanged',
): void {
  counts[entity][outcome] += 1;
}

function key(sourceSystem: string, externalId: string): string {
  return JSON.stringify([sourceSystem, externalId]);
}

function recordValue(record: EtlCsvRecord, field: string): string {
  const value = record[field];
  if (typeof value !== 'string') {
    throw new BadRequestException({
      code: 'ETL_INVALID_CSV_VALUE',
      message: 'A normalized ETL field is missing.',
    });
  }
  return value;
}

function required(record: EtlCsvRecord, field: string): string {
  const value = recordValue(record, field);
  if (value.trim() === '') {
    throw new BadRequestException({
      code: 'ETL_INVALID_CSV_VALUE',
      message: 'A required normalized ETL field is empty.',
    });
  }
  return value;
}

function optional(record: EtlCsvRecord, field: string): string | null {
  const value = recordValue(record, field);
  return value === '' ? null : value;
}

function decimal(value: string): Prisma.Decimal {
  try {
    return new Prisma.Decimal(value);
  } catch {
    throw new BadRequestException({
      code: 'ETL_INVALID_CSV_VALUE',
      message: 'A normalized decimal value is invalid.',
    });
  }
}

function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function timestamp(value: string): Date {
  const fraction = value.match(/\.(\d+)Z$/)?.[1] ?? '';
  if (fraction.length > 3 && /[1-9]/.test(fraction.slice(3))) {
    throw new BadRequestException({
      code: 'ETL_TIMESTAMP_PRECISION_UNSUPPORTED',
      message:
        'ETL timestamps with precision finer than milliseconds cannot be persisted without loss.',
    });
  }
  const date = new Date(value);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 19) !== value.slice(0, 19)
  ) {
    throw new BadRequestException({
      code: 'ETL_INVALID_CSV_VALUE',
      message: 'A normalized timestamp is invalid.',
    });
  }
  return date;
}

function lineNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2_147_483_647) {
    throw new BadRequestException({
      code: 'ETL_INVALID_CSV_VALUE',
      message: 'A normalized line number is invalid.',
    });
  }
  return parsed;
}

function sameDecimal(left: Prisma.Decimal, right: Prisma.Decimal): boolean {
  return left.equals(right);
}

function sameDate(left: Date, right: Date): boolean {
  return left.getTime() === right.getTime();
}

function recordIdentity(record: EtlCsvRecord): string {
  return key(required(record, 'sourceSystem'), required(record, 'externalId'));
}

function referenceIdentity(
  record: EtlCsvRecord,
  sourceField: string,
  externalField: string,
): string {
  return key(required(record, sourceField), required(record, externalField));
}

function groupByIdentity(
  records: EtlCsvRecord[],
  sourceField: string,
  externalField: string,
): Map<string, EtlCsvRecord[]> {
  const groups = new Map<string, EtlCsvRecord[]>();
  for (const record of records) {
    const identity = referenceIdentity(record, sourceField, externalField);
    const group = groups.get(identity);
    if (group) {
      group.push(record);
    } else {
      groups.set(identity, [record]);
    }
  }
  return groups;
}

function takeLines(
  groups: Map<string, EtlCsvRecord[]>,
  identity: string,
): EtlCsvRecord[] {
  const lines = groups.get(identity);
  if (!lines || lines.length === 0) {
    throw new BadRequestException({
      code: 'ETL_DOCUMENT_LINES_MISSING',
      message: 'A document has no normalized line items.',
    });
  }
  groups.delete(identity);
  const seen = new Set<number>();
  for (const line of lines) {
    const number = lineNumber(required(line, 'lineNumber'));
    if (seen.has(number)) {
      throw new BadRequestException({
        code: 'ETL_DUPLICATE_LINE_NUMBER',
        message: 'A document contains duplicate line numbers.',
      });
    }
    seen.add(number);
  }
  return lines.sort(
    (left, right) =>
      lineNumber(required(left, 'lineNumber')) -
      lineNumber(required(right, 'lineNumber')),
  );
}

function rejectOrphanLines(groups: Map<string, EtlCsvRecord[]>): void {
  if (groups.size > 0) {
    throw new BadRequestException({
      code: 'ETL_ORPHAN_LINE',
      message: 'A normalized line references a document absent from the batch.',
    });
  }
}

function assertUniqueDocuments(records: EtlCsvRecord[]): void {
  const seen = new Set<string>();
  for (const record of records) {
    const identity = recordIdentity(record);
    if (seen.has(identity)) {
      throw new BadRequestException({
        code: 'ETL_DUPLICATE_DOCUMENT',
        message: 'A normalized document identifier occurs more than once.',
      });
    }
    seen.add(identity);
  }
}

function metadataField(
  metadata: Prisma.JsonValue | null,
  field: string,
): Prisma.JsonValue | undefined {
  if (
    metadata === null ||
    typeof metadata !== 'object' ||
    Array.isArray(metadata)
  ) {
    return undefined;
  }
  return metadata[field];
}

function jsonRecord(value: Prisma.JsonValue | undefined): JsonRecord | null {
  return value !== undefined &&
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function storedCount(
  value: Prisma.JsonValue | undefined,
  field: string,
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Stored ETL import metadata is missing ${field}.`);
  }
  return value;
}

function storedPersistenceCounts(
  value: Prisma.JsonValue | undefined,
): PersistenceCounts {
  const record = jsonRecord(value);
  if (!record) {
    throw new Error('Stored ETL import metadata has invalid entity counts.');
  }
  const readEntity = (name: CountName): EntityCounts => {
    const entity = jsonRecord(record[name]);
    if (!entity) {
      throw new Error(`Stored ETL import metadata is missing ${name} counts.`);
    }
    return {
      created: storedCount(entity.created, `${name}.created`),
      unchanged: storedCount(entity.unchanged, `${name}.unchanged`),
    };
  };
  return {
    vendors: readEntity('vendors'),
    purchaseOrders: readEntity('purchaseOrders'),
    purchaseOrderItems: readEntity('purchaseOrderItems'),
    invoices: readEntity('invoices'),
    invoiceItems: readEntity('invoiceItems'),
    goodsReceipts: readEntity('goodsReceipts'),
    goodsReceiptItems: readEntity('goodsReceiptItems'),
  };
}

function stageOf(metadata: Prisma.JsonValue | null): string | undefined {
  const stage = metadataField(metadata, 'stage');
  return typeof stage === 'string' ? stage : undefined;
}

function fingerprintOf(metadata: Prisma.JsonValue | null): string | undefined {
  const fingerprint = metadataField(metadata, 'inputFingerprint');
  return typeof fingerprint === 'string' ? fingerprint : undefined;
}

function isPrismaErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

function safeFailureCode(error: unknown): string {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (
      typeof response === 'object' &&
      response !== null &&
      'code' in response &&
      typeof response.code === 'string' &&
      /^[A-Z0-9_]+$/.test(response.code)
    ) {
      return response.code;
    }
  }
  if (isPrismaErrorCode(error, 'P2002')) {
    return 'ETL_BUSINESS_KEY_CONFLICT';
  }
  if (isPrismaErrorCode(error, 'P2003')) {
    return 'ETL_REFERENCE_NOT_FOUND';
  }
  return 'ETL_PERSISTENCE_FAILED';
}

function resultFromMetadata(
  runId: string,
  etlRunId: string,
  inputFingerprint: string,
  recordsRead: number,
  recordsWritten: number,
  metadata: Prisma.JsonValue | null,
): EtlImportResponse {
  const importSummary = metadataField(metadata, 'import');
  const importRecord = jsonRecord(importSummary);
  if (importRecord?.status !== 'SUCCEEDED') {
    throw new Error(
      'Stored ETL import metadata has an invalid completion state.',
    );
  }
  const counts = storedPersistenceCounts(importRecord.counts);
  const recordsProcessed = storedCount(
    importRecord.recordsProcessed,
    'recordsProcessed',
  );
  const recordsCreated = storedCount(
    importRecord.recordsCreated,
    'recordsCreated',
  );
  const recordsUnchanged = storedCount(
    importRecord.recordsUnchanged,
    'recordsUnchanged',
  );
  const conflicts = storedCount(importRecord.conflicts, 'conflicts');
  const completedAt =
    typeof importRecord.finishedAt === 'string'
      ? importRecord.finishedAt
      : null;
  if (
    completedAt === null ||
    recordsCreated !== recordsWritten ||
    recordsCreated !== countCreated(counts) ||
    recordsUnchanged !== countUnchanged(counts) ||
    conflicts !== 0
  ) {
    throw new Error(
      'Stored ETL import metadata does not match the completed run.',
    );
  }
  return {
    runId,
    etlRunId,
    status: 'SUCCEEDED',
    persistence: 'COMPLETED',
    idempotent: true,
    contractVersion: ETL_CONTRACT_VERSION,
    inputFingerprint,
    recordsRead,
    recordsProcessed,
    recordsWritten,
    recordsCreated,
    recordsUnchanged,
    conflicts,
    counts,
    completedAt,
  };
}

@Injectable()
export class EtlPersistenceService {
  constructor(private readonly prisma: PrismaService) {}

  async persist(
    bundle: ValidatedEtlBundle,
    actor: AuthenticatedUser,
  ): Promise<EtlImportResponse> {
    const run = await this.findOrCreateValidatedRun(bundle, actor);
    if (
      run.status === 'SUCCEEDED' &&
      stageOf(run.metadata) === 'IMPORT_SUCCEEDED'
    ) {
      return resultFromMetadata(
        bundle.runId,
        run.id,
        bundle.inputFingerprint,
        run.recordsRead,
        run.recordsWritten,
        run.metadata,
      );
    }

    try {
      return await this.prisma.$transaction(async (transaction) => {
        await this.lockRun(transaction, bundle.runId);
        const currentRun = await transaction.etlRun.findUnique({
          where: { runId: bundle.runId },
        });
        if (!currentRun) {
          throw new ConflictException({
            code: 'ETL_RUN_NOT_FOUND',
            message: 'The validated ETL run is no longer available.',
          });
        }
        this.assertFingerprint(currentRun.metadata, bundle.inputFingerprint);
        if (
          currentRun.status === 'SUCCEEDED' &&
          stageOf(currentRun.metadata) === 'IMPORT_SUCCEEDED'
        ) {
          return resultFromMetadata(
            bundle.runId,
            currentRun.id,
            bundle.inputFingerprint,
            currentRun.recordsRead,
            currentRun.recordsWritten,
            currentRun.metadata,
          );
        }
        if (
          currentRun.status !== 'VALIDATED' &&
          currentRun.status !== 'FAILED'
        ) {
          throw new ConflictException({
            code: 'ETL_RUN_STATE_CONFLICT',
            message: 'The ETL run is not eligible for persistence.',
          });
        }

        const importStartedAt = new Date();
        await transaction.etlRun.update({
          where: { id: currentRun.id },
          data: {
            status: 'IMPORTING',
            finishedAt: null,
            errorMessage: null,
            metadata: {
              stage: 'IMPORTING',
              runId: bundle.runId,
              contractVersion: ETL_CONTRACT_VERSION,
              inputFingerprint: bundle.inputFingerprint,
              outputCounts: bundle.outputCounts,
              importStartedAt: importStartedAt.toISOString(),
            },
          },
        });

        const counts = await this.persistBusinessRecords(transaction, bundle);
        const finishedAt = new Date();
        const recordsWritten = countCreated(counts);
        const importMetadata: Prisma.InputJsonObject = {
          vendors: {
            created: counts.vendors.created,
            unchanged: counts.vendors.unchanged,
          },
          purchaseOrders: {
            created: counts.purchaseOrders.created,
            unchanged: counts.purchaseOrders.unchanged,
          },
          purchaseOrderItems: {
            created: counts.purchaseOrderItems.created,
            unchanged: counts.purchaseOrderItems.unchanged,
          },
          invoices: {
            created: counts.invoices.created,
            unchanged: counts.invoices.unchanged,
          },
          invoiceItems: {
            created: counts.invoiceItems.created,
            unchanged: counts.invoiceItems.unchanged,
          },
          goodsReceipts: {
            created: counts.goodsReceipts.created,
            unchanged: counts.goodsReceipts.unchanged,
          },
          goodsReceiptItems: {
            created: counts.goodsReceiptItems.created,
            unchanged: counts.goodsReceiptItems.unchanged,
          },
        };
        const metadata: Prisma.InputJsonObject = {
          stage: 'IMPORT_SUCCEEDED',
          runId: bundle.runId,
          contractVersion: ETL_CONTRACT_VERSION,
          inputFingerprint: bundle.inputFingerprint,
          outputCounts: bundle.outputCounts,
          artifactSha256: bundle.artifactSha256,
          import: {
            status: 'SUCCEEDED',
            startedAt: importStartedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
            recordsProcessed: countProcessed(bundle),
            recordsCreated: recordsWritten,
            recordsUnchanged: countUnchanged(counts),
            conflicts: 0,
            counts: importMetadata,
          },
        };

        await transaction.etlRun.update({
          where: { id: currentRun.id },
          data: {
            status: 'SUCCEEDED',
            finishedAt,
            recordsWritten,
            recordsRejected: 0,
            errorMessage: null,
            metadata,
          },
        });
        await transaction.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'ETL_IMPORT_SUCCEEDED',
            entityType: 'ETL_RUN',
            entityId: currentRun.id,
            afterState: {
              runId: bundle.runId,
              inputFingerprint: bundle.inputFingerprint,
              recordsProcessed: countProcessed(bundle),
              recordsCreated: recordsWritten,
              recordsUnchanged: countUnchanged(counts),
              recordsWritten,
              conflicts: 0,
              counts: importMetadata,
            },
          },
        });

        return {
          runId: bundle.runId,
          etlRunId: currentRun.id,
          status: 'SUCCEEDED',
          persistence: 'COMPLETED',
          idempotent: false,
          contractVersion: ETL_CONTRACT_VERSION,
          inputFingerprint: bundle.inputFingerprint,
          recordsRead: currentRun.recordsRead,
          recordsProcessed: countProcessed(bundle),
          recordsWritten,
          recordsCreated: recordsWritten,
          recordsUnchanged: countUnchanged(counts),
          conflicts: 0,
          counts,
          completedAt: finishedAt.toISOString(),
        };
      });
    } catch (error) {
      const publicError = isPrismaErrorCode(error, 'P2002')
        ? new ConflictException({
            code: 'ETL_BUSINESS_KEY_CONFLICT',
            message:
              'The ETL batch conflicts with an existing business identifier.',
          })
        : error;
      try {
        await this.markFailed(
          run.id,
          bundle,
          actor,
          safeFailureCode(publicError),
        );
      } catch (failureRecordingError) {
        throw new AggregateError(
          [publicError, failureRecordingError],
          'ETL persistence failed and its failure record could not be saved.',
        );
      }
      throw publicError;
    }
  }

  private async findOrCreateValidatedRun(
    bundle: ValidatedEtlBundle,
    actor: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockRun(transaction, bundle.runId);
      let existingRun = await transaction.etlRun.findUnique({
        where: { runId: bundle.runId },
      });

      if (!existingRun) {
        const legacyRun = await transaction.etlRun.findFirst({
          where: {
            sourceSystem: ETL_SOURCE_SYSTEM,
            status: 'SUCCEEDED',
            recordsWritten: 0,
            metadata: { path: ['runId'], equals: bundle.runId },
          },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        });
        if (legacyRun && stageOf(legacyRun.metadata) === 'RECEIVED_VALIDATED') {
          this.assertFingerprint(legacyRun.metadata, bundle.inputFingerprint);
          existingRun = await transaction.etlRun.update({
            where: { id: legacyRun.id },
            data: {
              runId: bundle.runId,
              status: 'VALIDATED',
              finishedAt: null,
            },
          });
        }
      }

      if (existingRun) {
        this.assertFingerprint(existingRun.metadata, bundle.inputFingerprint);
        if (
          existingRun.status === 'SUCCEEDED' &&
          stageOf(existingRun.metadata) === 'RECEIVED_VALIDATED' &&
          existingRun.recordsWritten === 0
        ) {
          existingRun = await transaction.etlRun.update({
            where: { id: existingRun.id },
            data: { status: 'VALIDATED', finishedAt: null },
          });
        }
        return existingRun;
      }

      const createdRun = await transaction.etlRun.create({
        data: {
          runId: bundle.runId,
          sourceSystem: ETL_SOURCE_SYSTEM,
          status: 'VALIDATED',
          recordsRead: bundle.statistics.overall.recordsRead,
          recordsWritten: 0,
          recordsRejected: 0,
          metadata: {
            stage: 'RECEIVED_VALIDATED',
            runId: bundle.runId,
            contractVersion: ETL_CONTRACT_VERSION,
            inputFingerprint: bundle.inputFingerprint,
            outputCounts: bundle.outputCounts,
            artifactSha256: bundle.artifactSha256,
          },
        },
      });
      await transaction.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'ETL_BUNDLE_VALIDATED',
          entityType: 'ETL_RUN',
          entityId: createdRun.id,
          afterState: {
            runId: bundle.runId,
            stage: 'RECEIVED_VALIDATED',
            inputFingerprint: bundle.inputFingerprint,
            outputCounts: bundle.outputCounts,
          },
        },
      });
      return createdRun;
    });
  }

  private assertFingerprint(
    metadata: Prisma.JsonValue | null,
    inputFingerprint: string,
  ): void {
    if (fingerprintOf(metadata) !== inputFingerprint) {
      throw new ConflictException({
        code: 'ETL_RUN_FINGERPRINT_CONFLICT',
        message: 'The ETL run identifier is associated with another input.',
      });
    }
  }

  private async lockRun(
    transaction: Transaction,
    runId: string,
  ): Promise<void> {
    await transaction.$queryRaw<{ acquired: number }[]>`
      SELECT 1::int AS acquired
      FROM (
        SELECT pg_advisory_xact_lock(hashtextextended(${runId}, 0))
      ) AS lock_result
    `;
  }

  private async markFailed(
    etlRunId: string,
    bundle: ValidatedEtlBundle,
    actor: AuthenticatedUser,
    failureCode: string,
  ): Promise<void> {
    const failedAt = new Date();
    await this.prisma.$transaction(async (transaction) => {
      await this.lockRun(transaction, bundle.runId);
      const currentRun = await transaction.etlRun.findUnique({
        where: { id: etlRunId },
      });
      if (!currentRun || currentRun.status === 'SUCCEEDED') {
        return;
      }
      await transaction.etlRun.update({
        where: { id: etlRunId },
        data: {
          status: 'FAILED',
          finishedAt: failedAt,
          recordsWritten: 0,
          recordsRejected: 1,
          errorMessage: 'ETL persistence failed.',
          metadata: {
            stage: 'IMPORT_FAILED',
            runId: bundle.runId,
            contractVersion: ETL_CONTRACT_VERSION,
            inputFingerprint: bundle.inputFingerprint,
            outputCounts: bundle.outputCounts,
            recordsProcessed: countProcessed(bundle),
            recordsCreated: 0,
            recordsUnchanged: 0,
            conflicts:
              failureCode === 'ETL_BUSINESS_DATA_CONFLICT' ||
              failureCode === 'ETL_BUSINESS_KEY_CONFLICT'
                ? 1
                : 0,
            failureCode,
            failedAt: failedAt.toISOString(),
          },
        },
      });
      await transaction.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'ETL_IMPORT_FAILED',
          entityType: 'ETL_RUN',
          entityId: etlRunId,
          afterState: {
            runId: bundle.runId,
            inputFingerprint: bundle.inputFingerprint,
            stage: 'IMPORT_FAILED',
            recordsProcessed: countProcessed(bundle),
            recordsCreated: 0,
            recordsUnchanged: 0,
            failureCode,
            conflicts:
              failureCode === 'ETL_BUSINESS_DATA_CONFLICT' ||
              failureCode === 'ETL_BUSINESS_KEY_CONFLICT'
                ? 1
                : 0,
          },
        },
      });
    });
  }

  private async persistBusinessRecords(
    transaction: Transaction,
    bundle: ValidatedEtlBundle,
  ): Promise<PersistenceCounts> {
    const counts = emptyCounts();
    const vendors = await this.persistVendors(
      transaction,
      bundle.records.vendors,
      counts,
    );
    const purchaseOrders = await this.persistPurchaseOrders(
      transaction,
      bundle,
      vendors,
      counts,
    );
    await this.persistInvoices(
      transaction,
      bundle,
      vendors,
      purchaseOrders,
      counts,
    );
    // Receipts change order balances, so every order they touch is locked
    // (ascending id) with the same lock the API uses, and the balances are
    // rebuilt from the receipts before the transaction ends.
    const receiptOrderIds = await this.lockReferencedOrders(
      transaction,
      bundle,
    );
    await this.persistGoodsReceipts(
      transaction,
      bundle,
      vendors,
      purchaseOrders,
      counts,
    );
    await rebuildPurchaseOrderBalances(transaction, receiptOrderIds);
    return counts;
  }

  private async lockReferencedOrders(
    transaction: Transaction,
    bundle: ValidatedEtlBundle,
  ): Promise<string[]> {
    const references = new Map<
      string,
      { sourceSystem: string; externalId: string }
    >();
    for (const receipt of bundle.records.goodsReceipts) {
      const sourceSystem = required(receipt, 'purchaseOrderSourceSystem');
      const externalId = required(receipt, 'purchaseOrderExternalId');
      references.set(key(sourceSystem, externalId), {
        sourceSystem,
        externalId,
      });
    }
    if (references.size === 0) {
      return [];
    }
    const orders = await transaction.purchaseOrder.findMany({
      where: { OR: [...references.values()] },
      select: { id: true },
    });
    const ids = orders.map((order) => order.id);
    await lockPurchaseOrders(transaction, ids);
    return ids;
  }

  private async persistVendors(
    transaction: Transaction,
    records: EtlCsvRecord[],
    counts: PersistenceCounts,
  ): Promise<Map<string, { id: string }>> {
    assertUniqueDocuments(records);
    const vendors = new Map<string, { id: string }>();
    for (const record of records) {
      const sourceSystem = required(record, 'sourceSystem');
      const externalId = required(record, 'externalId');
      const vendorKey = key(sourceSystem, externalId);
      const data = {
        sourceSystem,
        externalId,
        name: required(record, 'name'),
        taxIdentifier: optional(record, 'taxIdentifier'),
        email: optional(record, 'email'),
        phone: optional(record, 'phone'),
        address: optional(record, 'address'),
        city: optional(record, 'city'),
        countryCode: required(record, 'countryCode'),
      };
      const existing = await transaction.vendor.findUnique({
        where: { sourceSystem_externalId: { sourceSystem, externalId } },
      });
      const taxMatch = data.taxIdentifier
        ? await transaction.vendor.findUnique({
            where: { taxIdentifier: data.taxIdentifier },
          })
        : null;
      if (taxMatch && taxMatch.id !== existing?.id) {
        throw this.businessConflict('A vendor tax identifier is already used.');
      }
      if (existing) {
        if (
          existing.name !== data.name ||
          existing.taxIdentifier !== data.taxIdentifier ||
          existing.email !== data.email ||
          existing.phone !== data.phone ||
          existing.address !== data.address ||
          existing.city !== data.city ||
          existing.countryCode.trim() !== data.countryCode ||
          existing.sourceSystem !== data.sourceSystem ||
          existing.externalId !== data.externalId
        ) {
          throw this.businessConflict(
            'An existing vendor differs from the batch.',
          );
        }
        vendors.set(vendorKey, { id: existing.id });
        increment(counts, 'vendors', 'unchanged');
      } else {
        const created = await transaction.vendor.create({ data });
        vendors.set(vendorKey, { id: created.id });
        increment(counts, 'vendors', 'created');
      }
    }
    return vendors;
  }

  private async resolveVendor(
    transaction: Transaction,
    vendors: Map<string, { id: string }>,
    sourceSystem: string,
    externalId: string,
  ): Promise<{ id: string }> {
    const vendorKey = key(sourceSystem, externalId);
    const inBatch = vendors.get(vendorKey);
    if (inBatch) {
      return inBatch;
    }
    const existing = await transaction.vendor.findUnique({
      where: { sourceSystem_externalId: { sourceSystem, externalId } },
      select: { id: true },
    });
    if (!existing) {
      throw new BadRequestException({
        code: 'ETL_VENDOR_REFERENCE_NOT_FOUND',
        message: 'A referenced vendor does not exist.',
      });
    }
    vendors.set(vendorKey, existing);
    return existing;
  }

  private async persistPurchaseOrders(
    transaction: Transaction,
    bundle: ValidatedEtlBundle,
    vendors: Map<string, { id: string }>,
    counts: PersistenceCounts,
  ): Promise<Map<string, OrderReference>> {
    const records = bundle.records.purchaseOrders;
    assertUniqueDocuments(records);
    const linesByOrder = groupByIdentity(
      bundle.records.purchaseOrderItems,
      'purchaseOrderSourceSystem',
      'purchaseOrderExternalId',
    );
    const orders = new Map<string, OrderReference>();

    for (const record of records) {
      const sourceSystem = required(record, 'sourceSystem');
      const externalId = required(record, 'externalId');
      const orderKey = key(sourceSystem, externalId);
      const lines = takeLines(linesByOrder, orderKey);
      const vendor = await this.resolveVendor(
        transaction,
        vendors,
        required(record, 'vendorSourceSystem'),
        required(record, 'vendorExternalId'),
      );
      const data = {
        sourceSystem,
        externalId,
        vendorId: vendor.id,
        orderNumber: required(record, 'orderNumber'),
        orderedAt: timestamp(required(record, 'orderedAt')),
        expectedAt: optional(record, 'expectedAt')
          ? dateOnly(required(record, 'expectedAt'))
          : null,
        status: this.purchaseOrderStatus(required(record, 'status')),
        currencyCode: required(record, 'currencyCode'),
      };
      const existingBySource = await transaction.purchaseOrder.findUnique({
        where: { sourceSystem_externalId: { sourceSystem, externalId } },
        include: { items: true },
      });
      const existingByBusinessKey = await transaction.purchaseOrder.findUnique({
        where: {
          vendorId_orderNumber: {
            vendorId: vendor.id,
            orderNumber: data.orderNumber,
          },
        },
        include: { items: true },
      });
      if (
        existingBySource &&
        existingByBusinessKey &&
        existingBySource.id !== existingByBusinessKey.id
      ) {
        throw this.businessConflict(
          'A purchase-order business identifier is already used.',
        );
      }
      const existing = existingBySource ?? existingByBusinessKey;
      if (existing) {
        if (
          existing.sourceSystem !== sourceSystem ||
          existing.externalId !== externalId ||
          existing.vendorId !== data.vendorId ||
          existing.orderNumber !== data.orderNumber ||
          !sameDate(existing.orderedAt, data.orderedAt) ||
          !sameNullableDate(existing.expectedAt, data.expectedAt) ||
          existing.status !== data.status ||
          existing.currencyCode.trim() !== data.currencyCode ||
          !this.samePurchaseOrderLines(existing.items, lines)
        ) {
          throw this.businessConflict(
            'An existing purchase order or its lines differ from the batch.',
          );
        }
        orders.set(orderKey, this.orderReference(existing));
        increment(counts, 'purchaseOrders', 'unchanged');
        for (const _line of lines) {
          increment(counts, 'purchaseOrderItems', 'unchanged');
        }
      } else {
        // Derived amounts (never part of the ETL comparison): the ETL carries
        // no tax, so the rate stays unknown and tax is zero.
        const lineAmounts = lines.map((line) =>
          calculateLineAmounts({
            quantity: decimal(required(line, 'quantity')).toString(),
            unitPrice: decimal(required(line, 'unitPrice')).toString(),
            taxRate: null,
          }),
        );
        const totals = calculateTotals(lineAmounts);
        const created = await transaction.purchaseOrder.create({
          data: {
            ...data,
            origin: 'ETL_IMPORTED',
            subtotal: totals.subtotal.toFixed(4),
            taxAmount: '0',
            totalAmount: totals.totalAmount.toFixed(4),
          },
        });
        const itemsByLineNumber = new Map<number, string>();
        for (const [lineIndex, line] of lines.entries()) {
          const number = lineNumber(required(line, 'lineNumber'));
          const item = await transaction.purchaseOrderItem.create({
            data: {
              purchaseOrderId: created.id,
              lineNumber: number,
              description: required(line, 'description'),
              quantity: decimal(required(line, 'quantity')),
              unitOfMeasure: required(line, 'unitOfMeasure'),
              unitPrice: decimal(required(line, 'unitPrice')),
              lineSubtotal: lineAmounts[lineIndex].lineSubtotal.toFixed(4),
              lineTotal: lineAmounts[lineIndex].lineTotal.toFixed(4),
              taxAmount: '0',
            },
          });
          itemsByLineNumber.set(number, item.id);
          increment(counts, 'purchaseOrderItems', 'created');
        }
        orders.set(orderKey, {
          id: created.id,
          vendorId: created.vendorId,
          orderNumber: created.orderNumber,
          itemsByLineNumber,
        });
        increment(counts, 'purchaseOrders', 'created');
      }
    }
    rejectOrphanLines(linesByOrder);
    return orders;
  }

  private orderReference(order: PurchaseOrderWithItems): OrderReference {
    return {
      id: order.id,
      vendorId: order.vendorId,
      orderNumber: order.orderNumber,
      itemsByLineNumber: new Map(
        order.items.map((item) => [item.lineNumber, item.id]),
      ),
    };
  }

  private async resolvePurchaseOrder(
    transaction: Transaction,
    orders: Map<string, OrderReference>,
    sourceSystem: string,
    externalId: string,
    vendorId: string,
    orderNumber: string,
  ): Promise<OrderReference> {
    const orderKey = key(sourceSystem, externalId);
    let order = orders.get(orderKey);
    if (!order) {
      const existing = await transaction.purchaseOrder.findUnique({
        where: { sourceSystem_externalId: { sourceSystem, externalId } },
        include: { items: true },
      });
      if (!existing) {
        throw new BadRequestException({
          code: 'ETL_PURCHASE_ORDER_REFERENCE_NOT_FOUND',
          message: 'A referenced purchase order does not exist.',
        });
      }
      order = this.orderReference(existing);
      orders.set(orderKey, order);
    }
    if (order.vendorId !== vendorId || order.orderNumber !== orderNumber) {
      throw new BadRequestException({
        code: 'ETL_PURCHASE_ORDER_REFERENCE_MISMATCH',
        message: 'A purchase-order reference does not match its document.',
      });
    }
    return order;
  }

  private async persistInvoices(
    transaction: Transaction,
    bundle: ValidatedEtlBundle,
    vendors: Map<string, { id: string }>,
    orders: Map<string, OrderReference>,
    counts: PersistenceCounts,
  ): Promise<void> {
    const records = bundle.records.invoices;
    assertUniqueDocuments(records);
    const linesByInvoice = groupByIdentity(
      bundle.records.invoiceItems,
      'invoiceSourceSystem',
      'invoiceExternalId',
    );
    for (const record of records) {
      const sourceSystem = required(record, 'sourceSystem');
      const externalId = required(record, 'externalId');
      const invoiceKey = key(sourceSystem, externalId);
      const lines = takeLines(linesByInvoice, invoiceKey);
      const vendor = await this.resolveVendor(
        transaction,
        vendors,
        required(record, 'vendorSourceSystem'),
        required(record, 'vendorExternalId'),
      );
      const purchaseOrderSourceSystem = optional(
        record,
        'purchaseOrderSourceSystem',
      );
      const purchaseOrderExternalId = optional(
        record,
        'purchaseOrderExternalId',
      );
      const purchaseOrderNumber = optional(record, 'purchaseOrderNumber');
      if (
        Boolean(purchaseOrderSourceSystem) !==
          Boolean(purchaseOrderExternalId) ||
        Boolean(purchaseOrderExternalId) !== Boolean(purchaseOrderNumber)
      ) {
        throw new BadRequestException({
          code: 'ETL_PURCHASE_ORDER_REFERENCE_INVALID',
          message: 'An invoice has an incomplete purchase-order reference.',
        });
      }
      const order =
        purchaseOrderExternalId &&
        purchaseOrderSourceSystem &&
        purchaseOrderNumber
          ? await this.resolvePurchaseOrder(
              transaction,
              orders,
              purchaseOrderSourceSystem,
              purchaseOrderExternalId,
              vendor.id,
              purchaseOrderNumber,
            )
          : null;
      const data = {
        sourceSystem,
        externalId,
        vendorId: vendor.id,
        purchaseOrderId: order?.id ?? null,
        invoiceNumber: required(record, 'invoiceNumber'),
        invoiceDate: dateOnly(required(record, 'invoiceDate')),
        dueDate: optional(record, 'dueDate')
          ? dateOnly(required(record, 'dueDate'))
          : null,
        status: this.invoiceStatus(required(record, 'status')),
        currencyCode: required(record, 'currencyCode'),
        subtotal: decimal(required(record, 'subtotal')),
        taxAmount: decimal(required(record, 'taxAmount')),
        totalAmount: decimal(required(record, 'totalAmount')),
        notes: optional(record, 'notes'),
      };
      const lineData = lines.map((line) => {
        const itemOrderSource = optional(line, 'purchaseOrderSourceSystem');
        const itemOrderExternal = optional(line, 'purchaseOrderExternalId');
        const itemOrderNumber = optional(line, 'purchaseOrderNumber');
        const orderLineNumber = optional(line, 'purchaseOrderLineNumber');
        if (
          Boolean(itemOrderSource) !== Boolean(itemOrderExternal) ||
          Boolean(itemOrderExternal) !== Boolean(itemOrderNumber)
        ) {
          throw new BadRequestException({
            code: 'ETL_PURCHASE_ORDER_REFERENCE_INVALID',
            message:
              'An invoice line has an incomplete purchase-order reference.',
          });
        }
        if (
          order === null &&
          (itemOrderExternal !== null || orderLineNumber !== null)
        ) {
          throw new BadRequestException({
            code: 'ETL_PURCHASE_ORDER_REFERENCE_MISMATCH',
            message:
              'An invoice line references an order absent from its header.',
          });
        }
        if (
          order !== null &&
          (itemOrderSource !== purchaseOrderSourceSystem ||
            itemOrderExternal !== purchaseOrderExternalId ||
            itemOrderNumber !== purchaseOrderNumber)
        ) {
          throw new BadRequestException({
            code: 'ETL_PURCHASE_ORDER_REFERENCE_MISMATCH',
            message: 'An invoice line references a different purchase order.',
          });
        }
        const purchaseOrderItemId =
          order && orderLineNumber
            ? this.resolvePurchaseOrderItem(order, orderLineNumber)
            : null;
        return {
          lineNumber: lineNumber(required(line, 'lineNumber')),
          description: required(line, 'description'),
          quantity: decimal(required(line, 'quantity')),
          unitOfMeasure: required(line, 'unitOfMeasure'),
          unitPrice: decimal(required(line, 'unitPrice')),
          taxAmount: decimal(required(line, 'taxAmount')),
          lineTotal: decimal(required(line, 'lineTotal')),
          purchaseOrderItemId,
        };
      });

      const existingBySource = await transaction.invoice.findUnique({
        where: { sourceSystem_externalId: { sourceSystem, externalId } },
        include: { items: true },
      });
      const existingByBusinessKey = await transaction.invoice.findUnique({
        where: {
          vendorId_invoiceNumber: {
            vendorId: vendor.id,
            invoiceNumber: data.invoiceNumber,
          },
        },
        include: { items: true },
      });
      if (
        existingBySource &&
        existingByBusinessKey &&
        existingBySource.id !== existingByBusinessKey.id
      ) {
        throw this.businessConflict(
          'An invoice business identifier is already used.',
        );
      }
      const existing = existingBySource ?? existingByBusinessKey;
      if (existing) {
        if (
          existing.sourceSystem !== sourceSystem ||
          existing.externalId !== externalId ||
          existing.vendorId !== data.vendorId ||
          existing.purchaseOrderId !== data.purchaseOrderId ||
          existing.invoiceNumber !== data.invoiceNumber ||
          !sameDate(existing.invoiceDate, data.invoiceDate) ||
          !sameNullableDate(existing.dueDate, data.dueDate) ||
          existing.status !== data.status ||
          existing.currencyCode.trim() !== data.currencyCode ||
          !sameDecimal(existing.subtotal, data.subtotal) ||
          !sameDecimal(existing.taxAmount, data.taxAmount) ||
          !sameDecimal(existing.totalAmount, data.totalAmount) ||
          existing.notes !== data.notes ||
          !this.sameInvoiceLines(existing.items, lineData)
        ) {
          throw this.businessConflict(
            'An existing invoice or its lines differ from the batch.',
          );
        }
        increment(counts, 'invoices', 'unchanged');
        for (const _line of lines) {
          increment(counts, 'invoiceItems', 'unchanged');
        }
      } else {
        const created = await transaction.invoice.create({ data });
        for (const line of lineData) {
          await transaction.invoiceItem.create({
            data: { ...line, invoiceId: created.id },
          });
          increment(counts, 'invoiceItems', 'created');
        }
        increment(counts, 'invoices', 'created');
      }
    }
    rejectOrphanLines(linesByInvoice);
  }

  private resolvePurchaseOrderItem(
    order: OrderReference,
    value: string,
  ): string {
    const itemId = order.itemsByLineNumber.get(lineNumber(value));
    if (!itemId) {
      throw new BadRequestException({
        code: 'ETL_PURCHASE_ORDER_LINE_NOT_FOUND',
        message: 'A referenced purchase-order line does not exist.',
      });
    }
    return itemId;
  }

  private async persistGoodsReceipts(
    transaction: Transaction,
    bundle: ValidatedEtlBundle,
    vendors: Map<string, { id: string }>,
    orders: Map<string, OrderReference>,
    counts: PersistenceCounts,
  ): Promise<void> {
    const records = bundle.records.goodsReceipts;
    assertUniqueDocuments(records);
    const linesByReceipt = groupByIdentity(
      bundle.records.goodsReceiptItems,
      'goodsReceiptSourceSystem',
      'goodsReceiptExternalId',
    );
    for (const record of records) {
      const sourceSystem = required(record, 'sourceSystem');
      const externalId = required(record, 'externalId');
      const receiptKey = key(sourceSystem, externalId);
      const lines = takeLines(linesByReceipt, receiptKey);
      const vendor = await this.resolveVendor(
        transaction,
        vendors,
        required(record, 'vendorSourceSystem'),
        required(record, 'vendorExternalId'),
      );
      const purchaseOrder = await this.resolvePurchaseOrder(
        transaction,
        orders,
        required(record, 'purchaseOrderSourceSystem'),
        required(record, 'purchaseOrderExternalId'),
        vendor.id,
        required(record, 'purchaseOrderNumber'),
      );
      const data = {
        sourceSystem,
        externalId,
        vendorId: vendor.id,
        purchaseOrderId: purchaseOrder.id,
        receiptNumber: required(record, 'receiptNumber'),
        receivedAt: timestamp(required(record, 'receivedAt')),
        status: this.goodsReceiptStatus(required(record, 'status')),
      };
      const lineData = lines.map((line) => {
        if (
          required(line, 'purchaseOrderSourceSystem') !==
            required(record, 'purchaseOrderSourceSystem') ||
          required(line, 'purchaseOrderExternalId') !==
            required(record, 'purchaseOrderExternalId') ||
          required(line, 'purchaseOrderNumber') !==
            required(record, 'purchaseOrderNumber')
        ) {
          throw new BadRequestException({
            code: 'ETL_PURCHASE_ORDER_REFERENCE_MISMATCH',
            message: 'A receipt line references a different purchase order.',
          });
        }
        return {
          lineNumber: lineNumber(required(line, 'lineNumber')),
          description: required(line, 'description'),
          quantityReceived: decimal(required(line, 'quantityReceived')),
          unitOfMeasure: required(line, 'unitOfMeasure'),
          purchaseOrderItemId: this.resolvePurchaseOrderItem(
            purchaseOrder,
            required(line, 'purchaseOrderLineNumber'),
          ),
        };
      });
      const existingBySource = await transaction.goodsReceipt.findUnique({
        where: { sourceSystem_externalId: { sourceSystem, externalId } },
        include: { items: true },
      });
      const existingByBusinessKey = await transaction.goodsReceipt.findUnique({
        where: {
          purchaseOrderId_receiptNumber: {
            purchaseOrderId: purchaseOrder.id,
            receiptNumber: data.receiptNumber,
          },
        },
        include: { items: true },
      });
      if (
        existingBySource &&
        existingByBusinessKey &&
        existingBySource.id !== existingByBusinessKey.id
      ) {
        throw this.businessConflict(
          'A goods-receipt business identifier is already used.',
        );
      }
      const existing = existingBySource ?? existingByBusinessKey;
      if (existing) {
        if (
          existing.sourceSystem !== sourceSystem ||
          existing.externalId !== externalId ||
          existing.vendorId !== data.vendorId ||
          existing.purchaseOrderId !== data.purchaseOrderId ||
          existing.receiptNumber !== data.receiptNumber ||
          !sameDate(existing.receivedAt, data.receivedAt) ||
          existing.status !== data.status ||
          !this.sameGoodsReceiptLines(existing.items, lineData)
        ) {
          throw this.businessConflict(
            'An existing goods receipt or its lines differ from the batch.',
          );
        }
        increment(counts, 'goodsReceipts', 'unchanged');
        for (const _line of lines) {
          increment(counts, 'goodsReceiptItems', 'unchanged');
        }
      } else {
        const created = await transaction.goodsReceipt.create({ data });
        for (const line of lineData) {
          await transaction.goodsReceiptItem.create({
            data: { ...line, goodsReceiptId: created.id },
          });
          increment(counts, 'goodsReceiptItems', 'created');
        }
        increment(counts, 'goodsReceipts', 'created');
      }
    }
    rejectOrphanLines(linesByReceipt);
  }

  private samePurchaseOrderLines(
    existing: PurchaseOrderWithItems['items'],
    incoming: EtlCsvRecord[],
  ): boolean {
    const sortedExisting = [...existing].sort(
      (left, right) => left.lineNumber - right.lineNumber,
    );
    return (
      sortedExisting.length === incoming.length &&
      sortedExisting.every((item, index) => {
        const line = incoming[index];
        return (
          item.lineNumber === lineNumber(required(line, 'lineNumber')) &&
          item.description === required(line, 'description') &&
          sameDecimal(item.quantity, decimal(required(line, 'quantity'))) &&
          item.unitOfMeasure === required(line, 'unitOfMeasure') &&
          sameDecimal(item.unitPrice, decimal(required(line, 'unitPrice')))
        );
      })
    );
  }

  private sameInvoiceLines(
    existing: InvoiceWithItems['items'],
    incoming: Array<{
      lineNumber: number;
      description: string;
      quantity: Prisma.Decimal;
      unitOfMeasure: string;
      unitPrice: Prisma.Decimal;
      taxAmount: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
      purchaseOrderItemId: string | null;
    }>,
  ): boolean {
    const sortedExisting = [...existing].sort(
      (left, right) => left.lineNumber - right.lineNumber,
    );
    return (
      sortedExisting.length === incoming.length &&
      sortedExisting.every((item, index) => {
        const line = incoming[index];
        return (
          item.lineNumber === line.lineNumber &&
          item.description === line.description &&
          sameDecimal(item.quantity, line.quantity) &&
          item.unitOfMeasure === line.unitOfMeasure &&
          sameDecimal(item.unitPrice, line.unitPrice) &&
          sameDecimal(item.taxAmount, line.taxAmount) &&
          sameDecimal(item.lineTotal, line.lineTotal) &&
          item.purchaseOrderItemId === line.purchaseOrderItemId
        );
      })
    );
  }

  private sameGoodsReceiptLines(
    existing: GoodsReceiptWithItems['items'],
    incoming: Array<{
      lineNumber: number;
      description: string;
      quantityReceived: Prisma.Decimal;
      unitOfMeasure: string;
      purchaseOrderItemId: string;
    }>,
  ): boolean {
    const sortedExisting = [...existing].sort(
      (left, right) => left.lineNumber - right.lineNumber,
    );
    return (
      sortedExisting.length === incoming.length &&
      sortedExisting.every((item, index) => {
        const line = incoming[index];
        return (
          item.lineNumber === line.lineNumber &&
          item.description === line.description &&
          sameDecimal(item.quantityReceived, line.quantityReceived) &&
          item.unitOfMeasure === line.unitOfMeasure &&
          item.purchaseOrderItemId === line.purchaseOrderItemId
        );
      })
    );
  }

  private invoiceStatus(value: string): InvoiceStatus {
    const status = invoiceStatuses[value];
    if (!status) {
      throw new BadRequestException({
        code: 'ETL_INVALID_CSV_VALUE',
        message: 'An invoice status is invalid.',
      });
    }
    return status;
  }

  private purchaseOrderStatus(value: string): PurchaseOrderStatus {
    const status = purchaseOrderStatuses[value];
    if (!status) {
      throw new BadRequestException({
        code: 'ETL_INVALID_CSV_VALUE',
        message: 'A purchase-order status is invalid.',
      });
    }
    return status;
  }

  private goodsReceiptStatus(value: string): GoodsReceiptStatus {
    const status = goodsReceiptStatuses[value];
    if (!status) {
      throw new BadRequestException({
        code: 'ETL_INVALID_CSV_VALUE',
        message: 'A goods-receipt status is invalid.',
      });
    }
    return status;
  }

  private businessConflict(message: string): ConflictException {
    return new ConflictException({
      code: 'ETL_BUSINESS_DATA_CONFLICT',
      message,
    });
  }
}

function sameNullableDate(left: Date | null, right: Date | null): boolean {
  return left === null
    ? right === null
    : right !== null && sameDate(left, right);
}
