import { BadRequestException, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { EtlPersistenceService } from './etl-persistence.service.js';
import { EtlService } from './etl.service.js';
import { createEtlBundle } from '../../test/etl-fixtures.js';

const actor = {
  id: 'analyst-id',
  email: 'analyst@example.test',
  role: 'AP_ANALYST' as const,
};

describe('EtlService', () => {
  it('lists ETL runs using the expected source filter and pagination', async () => {
    const run = {
      id: 'run-id',
      runId: 'etl-0123456789abcdef01234567',
      status: 'SUCCEEDED',
      startedAt: new Date('2025-01-01T00:00:00.000Z'),
      finishedAt: new Date('2025-01-01T00:00:01.000Z'),
      recordsRead: 6,
      recordsWritten: 10,
      recordsRejected: 0,
      metadata: {
        stage: 'IMPORT_SUCCEEDED',
        contractVersion: '1.1',
        inputFingerprint: 'a'.repeat(64),
      },
    };
    const prisma = {
      etlRun: {
        findMany: vi.fn().mockResolvedValue([run]),
        count: vi.fn().mockResolvedValue(1),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EtlService,
        { provide: PrismaService, useValue: prisma },
        { provide: EtlPersistenceService, useValue: { persist: vi.fn() } },
      ],
    }).compile();
    const service = moduleRef.get(EtlService);

    await expect(
      service.listRuns({ page: 2, pageSize: 5 }),
    ).resolves.toMatchObject({
      data: [
        {
          id: 'run-id',
          runId: 'etl-0123456789abcdef01234567',
          status: 'SUCCEEDED',
          recordsRead: 6,
          recordsWritten: 10,
        },
      ],
      pagination: { page: 2, pageSize: 5, totalItems: 1, totalPages: 1 },
    });
    expect(prisma.etlRun.findMany).toHaveBeenCalledWith({
      where: { sourceSystem: 'INVOICE_INTELLIGENCE_ETL' },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      skip: 5,
      take: 5,
    });
    expect(prisma.etlRun.count).toHaveBeenCalledWith({
      where: { sourceSystem: 'INVOICE_INTELLIGENCE_ETL' },
    });
    await moduleRef.close();
  });

  it.each(['findMany', 'count'] as const)(
    'logs only safe Prisma metadata when the %s run query fails',
    async (operation) => {
      const error = Object.assign(
        new Error('sensitive connection and query details'),
        { code: 'P2022', meta: { column: '"public"."EtlRun"."runId"' } },
      );
      const prisma = {
        etlRun: {
          findMany:
            operation === 'findMany'
              ? vi.fn().mockRejectedValue(error)
              : vi.fn().mockResolvedValue([]),
          count:
            operation === 'count'
              ? vi.fn().mockRejectedValue(error)
              : vi.fn().mockResolvedValue(0),
        },
      };
      const moduleRef = await Test.createTestingModule({
        providers: [
          EtlService,
          { provide: PrismaService, useValue: prisma },
          { provide: EtlPersistenceService, useValue: { persist: vi.fn() } },
        ],
      }).compile();
      const logger = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const service = moduleRef.get(EtlService);

      try {
        await expect(service.listRuns({ page: 1, pageSize: 10 })).rejects.toBe(
          error,
        );
        expect(logger).toHaveBeenCalledExactlyOnceWith(
          `ETL run listing query failed [operation=${operation}] [prismaCode=P2022] [column=public.EtlRun.runId]`,
        );
        expect(logger.mock.calls.flat().join(' ')).not.toContain(
          'sensitive connection and query details',
        );
      } finally {
        logger.mockRestore();
        await moduleRef.close();
      }
    },
  );

  it('omits unsafe Prisma column metadata from diagnostic logs', async () => {
    const error = Object.assign(new Error('unsafe database details'), {
      code: 'P2022',
      meta: { column: 'EtlRun.runId; sensitive value' },
    });
    const prisma = {
      etlRun: {
        findMany: vi.fn().mockRejectedValue(error),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EtlService,
        { provide: PrismaService, useValue: prisma },
        { provide: EtlPersistenceService, useValue: { persist: vi.fn() } },
      ],
    }).compile();
    const logger = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const service = moduleRef.get(EtlService);

    try {
      await expect(service.listRuns({ page: 1, pageSize: 10 })).rejects.toBe(
        error,
      );
      expect(logger).toHaveBeenCalledExactlyOnceWith(
        'ETL run listing query failed [operation=findMany] [prismaCode=P2022]',
      );
      expect(logger.mock.calls.flat().join(' ')).not.toContain(
        'sensitive value',
      );
    } finally {
      logger.mockRestore();
      await moduleRef.close();
    }
  });

  it('validates the bundle and delegates persistence of parsed rows', async () => {
    const persistence = {
      persist: vi.fn().mockResolvedValue({
        runId: 'etl-0123456789abcdef01234567',
        status: 'SUCCEEDED',
        persistence: 'COMPLETED',
      }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EtlService,
        { provide: PrismaService, useValue: {} },
        { provide: EtlPersistenceService, useValue: persistence },
      ],
    }).compile();
    const service = moduleRef.get(EtlService);

    await expect(
      service.receive(createEtlBundle(), actor),
    ).resolves.toMatchObject({ status: 'SUCCEEDED', persistence: 'COMPLETED' });
    expect(persistence.persist).toHaveBeenCalledWith(
      expect.objectContaining({
        records: expect.objectContaining({
          vendors: [expect.objectContaining({ externalId: 'V-1' })],
          invoices: [expect.objectContaining({ invoiceNumber: 'F-100' })],
        }),
      }),
      actor,
    );
    await moduleRef.close();
  });

  it('records safe validation failures outside the persistence service', async () => {
    const transaction = {
      etlRun: {
        create: vi.fn().mockResolvedValue({ id: 'failed-run-id' }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-id' }) },
    };
    const prisma = {
      $transaction: vi.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const persistence = { persist: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EtlService,
        { provide: PrismaService, useValue: prisma },
        { provide: EtlPersistenceService, useValue: persistence },
      ],
    }).compile();
    const service = moduleRef.get(EtlService);
    const files = createEtlBundle();
    delete files['vendors.csv'];

    await expect(service.receive(files, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(persistence.persist).not.toHaveBeenCalled();
    expect(transaction.etlRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: 'ETL bundle validation failed.',
          metadata: expect.objectContaining({
            stage: 'RECEIVED_REJECTED',
            failureCode: 'ETL_FILE_SET_INVALID',
          }),
        }),
      }),
    );
    expect(transaction.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'ETL_BUNDLE_REJECTED',
          entityId: 'failed-run-id',
        }),
      }),
    );
    await moduleRef.close();
  });

  it('reports historical validation-only SUCCEEDED runs as VALIDATED', async () => {
    const prisma = {
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue({
          id: 'legacy-run-id',
          runId: null,
          sourceSystem: 'INVOICE_INTELLIGENCE_ETL',
          status: 'SUCCEEDED',
          startedAt: new Date('2025-01-01T00:00:00.000Z'),
          finishedAt: new Date('2025-01-01T00:00:01.000Z'),
          recordsRead: 3,
          recordsWritten: 0,
          recordsRejected: 0,
          metadata: {
            runId: 'etl-0123456789abcdef01234567',
            stage: 'RECEIVED_VALIDATED',
            contractVersion: '1.1',
            inputFingerprint: 'a'.repeat(64),
          },
        }),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        EtlService,
        { provide: PrismaService, useValue: prisma },
        { provide: EtlPersistenceService, useValue: { persist: vi.fn() } },
      ],
    }).compile();
    const service = moduleRef.get(EtlService);

    await expect(
      service.getRun('etl-0123456789abcdef01234567'),
    ).resolves.toMatchObject({
      runId: 'etl-0123456789abcdef01234567',
      status: 'VALIDATED',
      recordsWritten: 0,
    });
    expect(prisma.etlRun.findUnique).toHaveBeenCalledWith({
      where: { runId: 'etl-0123456789abcdef01234567' },
    });
    await moduleRef.close();
  });
});
