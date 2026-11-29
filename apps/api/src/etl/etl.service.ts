import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ETL_SOURCE_SYSTEM, MAX_JSON_BYTES } from './etl-contract.js';
import type { EtlRunQueryDto } from './dto/etl-run-query.dto.js';
import {
  validateEtlBundle,
  type EtlUploadedFiles,
} from './etl-bundle.validator.js';
import { EtlPersistenceService } from './etl-persistence.service.js';

const RUN_ID_PATTERN = /^etl-[0-9a-f]{24}$/;
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

function runIdentityFromManifest(
  files: EtlUploadedFiles,
): { runId: string; inputFingerprint: string } | undefined {
  const buffer = files['processed_manifest.json']?.[0]?.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_JSON_BYTES) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(buffer),
    );
  } catch {
    return undefined;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('runId' in value) ||
    !('inputFingerprint' in value) ||
    typeof value.runId !== 'string' ||
    typeof value.inputFingerprint !== 'string' ||
    !RUN_ID_PATTERN.test(value.runId) ||
    !FINGERPRINT_PATTERN.test(value.inputFingerprint) ||
    value.runId !== `etl-${value.inputFingerprint.slice(0, 24)}`
  ) {
    return undefined;
  }
  return {
    runId: value.runId,
    inputFingerprint: value.inputFingerprint,
  };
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
  return 'ETL_VALIDATION_FAILED';
}

function prismaKnownRequestCode(error: unknown): string | undefined {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    typeof error.code !== 'string' ||
    !/^P\d{4}$/.test(error.code)
  ) {
    return undefined;
  }
  return error.code;
}

function prismaMissingColumn(error: unknown): string | undefined {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 'P2022' ||
    !('meta' in error) ||
    typeof error.meta !== 'object' ||
    error.meta === null ||
    !('column' in error.meta) ||
    typeof error.meta.column !== 'string' ||
    error.meta.column.length > 200
  ) {
    return undefined;
  }

  const segments = error.meta.column
    .split('.')
    .map((segment) => segment.replace(/^["`]|["`]$/g, ''));
  if (
    segments.length > 3 ||
    segments.some((segment) => !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(segment))
  ) {
    return undefined;
  }
  return segments.join('.');
}

function runSummary(run: {
  id: string;
  runId: string | null;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  recordsRead: number;
  recordsWritten: number;
  recordsRejected: number;
  metadata: Prisma.JsonValue | null;
}) {
  const metadata =
    run.metadata !== null &&
    typeof run.metadata === 'object' &&
    !Array.isArray(run.metadata)
      ? run.metadata
      : null;
  return {
    id: run.id,
    runId:
      run.runId ??
      (metadata && typeof metadata.runId === 'string' ? metadata.runId : null),
    status:
      run.status === 'SUCCEEDED' &&
      run.recordsWritten === 0 &&
      metadata?.stage === 'RECEIVED_VALIDATED'
        ? 'VALIDATED'
        : run.status,
    stage:
      metadata && typeof metadata.stage === 'string' ? metadata.stage : null,
    contractVersion:
      metadata && typeof metadata.contractVersion === 'string'
        ? metadata.contractVersion
        : null,
    inputFingerprint:
      metadata && typeof metadata.inputFingerprint === 'string'
        ? metadata.inputFingerprint
        : null,
    failureCode:
      metadata && typeof metadata.failureCode === 'string'
        ? metadata.failureCode
        : null,
    outputCounts:
      metadata &&
      typeof metadata.outputCounts === 'object' &&
      metadata.outputCounts !== null &&
      !Array.isArray(metadata.outputCounts)
        ? metadata.outputCounts
        : null,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    recordsRead: run.recordsRead,
    recordsWritten: run.recordsWritten,
    recordsRejected: run.recordsRejected,
  };
}

@Injectable()
export class EtlService {
  private readonly logger = new Logger(EtlService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly persistence: EtlPersistenceService,
  ) {}

  async receive(files: EtlUploadedFiles, actor: AuthenticatedUser) {
    let bundle: ReturnType<typeof validateEtlBundle>;
    try {
      bundle = validateEtlBundle(files);
    } catch (error) {
      await this.recordFailure(
        actor,
        safeFailureCode(error),
        runIdentityFromManifest(files),
      );
      throw error;
    }
    return this.persistence.persist(bundle, actor);
  }

  private async recordFailure(
    actor: AuthenticatedUser,
    failureCode: string,
    runIdentity?: { runId: string; inputFingerprint: string },
  ): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const failedRun = await transaction.etlRun.create({
        data: {
          sourceSystem: ETL_SOURCE_SYSTEM,
          status: 'FAILED',
          startedAt: now,
          finishedAt: now,
          recordsRead: 0,
          recordsWritten: 0,
          recordsRejected: 0,
          errorMessage: 'ETL bundle validation failed.',
          metadata: {
            stage: 'RECEIVED_REJECTED',
            failureCode,
            ...(runIdentity && {
              runId: runIdentity.runId,
              inputFingerprint: runIdentity.inputFingerprint,
            }),
          },
        },
      });
      await transaction.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'ETL_BUNDLE_REJECTED',
          entityType: 'ETL_RUN',
          entityId: failedRun.id,
          afterState: {
            stage: 'RECEIVED_REJECTED',
            failureCode,
            ...(runIdentity && {
              runId: runIdentity.runId,
              inputFingerprint: runIdentity.inputFingerprint,
            }),
          },
        },
      });
    });
  }

  async listRuns(query: EtlRunQueryDto) {
    const where = { sourceSystem: ETL_SOURCE_SYSTEM };
    const skip = (query.page - 1) * query.pageSize;
    const findRuns = async () => {
      try {
        return await this.prisma.etlRun.findMany({
          where,
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          skip,
          take: query.pageSize,
        });
      } catch (error) {
        this.logRunListQueryFailure('findMany', error);
        throw error;
      }
    };
    const countRuns = async () => {
      try {
        return await this.prisma.etlRun.count({ where });
      } catch (error) {
        this.logRunListQueryFailure('count', error);
        throw error;
      }
    };
    const [runs, totalItems] = await Promise.all([findRuns(), countRuns()]);

    return {
      data: runs.map(runSummary),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / query.pageSize),
      },
    };
  }

  private logRunListQueryFailure(
    operation: 'findMany' | 'count',
    error: unknown,
  ): void {
    const code = prismaKnownRequestCode(error);
    if (code) {
      const column = prismaMissingColumn(error);
      this.logger.error(
        `ETL run listing query failed [operation=${operation}] [prismaCode=${code}]${column ? ` [column=${column}]` : ''}`,
      );
    }
  }

  async getRun(runId: string) {
    if (!RUN_ID_PATTERN.test(runId)) {
      throw new BadRequestException({
        code: 'ETL_RUN_ID_INVALID',
        message: 'runId must be a valid ETL run identifier.',
      });
    }

    const indexedRun = await this.prisma.etlRun.findUnique({
      where: { runId },
    });
    const run =
      indexedRun?.sourceSystem === ETL_SOURCE_SYSTEM
        ? indexedRun
        : await this.prisma.etlRun.findFirst({
            where: {
              sourceSystem: ETL_SOURCE_SYSTEM,
              metadata: { path: ['runId'], equals: runId },
            },
            orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          });
    if (!run) {
      throw new NotFoundException({
        code: 'ETL_RUN_NOT_FOUND',
        message: 'ETL run was not found.',
      });
    }
    return runSummary(run);
  }
}
