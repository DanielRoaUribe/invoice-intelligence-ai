import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { createEtlBundle } from '../../test/etl-fixtures.js';
import { validateEtlBundle } from './etl-bundle.validator.js';
import { EtlPersistenceService } from './etl-persistence.service.js';

const actor = {
  id: 'analyst-id',
  email: 'analyst@example.test',
  role: 'AP_ANALYST' as const,
};

function createRun(bundle: ReturnType<typeof validateEtlBundle>) {
  return {
    id: 'database-run-id',
    runId: bundle.runId,
    sourceSystem: 'INVOICE_INTELLIGENCE_ETL',
    status: 'VALIDATED',
    startedAt: new Date('2025-01-01T00:00:00.000Z'),
    finishedAt: null,
    recordsRead: bundle.statistics.overall.recordsRead,
    recordsWritten: 0,
    recordsRejected: 0,
    errorMessage: null,
    metadata: {
      stage: 'RECEIVED_VALIDATED',
      runId: bundle.runId,
      contractVersion: '1.1',
      inputFingerprint: bundle.inputFingerprint,
      outputCounts: bundle.outputCounts,
      artifactSha256: bundle.artifactSha256,
    },
  };
}

function createPreparationTransaction(
  bundle: ReturnType<typeof validateEtlBundle>,
  existingRun: ReturnType<typeof createRun> | null = null,
) {
  const run = existingRun ?? createRun(bundle);
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    etlRun: {
      findUnique: vi.fn().mockResolvedValue(existingRun),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(run),
      update: vi.fn().mockResolvedValue(run),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-id' }) },
  };
}

function createBusinessTransaction(
  bundle: ReturnType<typeof validateEtlBundle>,
  options?: {
    existingVendor?: Record<string, unknown> | null;
    failOnInvoiceItem?: boolean;
  },
) {
  const run = createRun(bundle);
  const existingVendor = options?.existingVendor ?? null;
  const invoiceItemCreate = vi.fn(async () => {
    if (options?.failOnInvoiceItem) {
      throw new Error('simulated persistence failure');
    }
    return { id: 'invoice-item-id' };
  });
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    etlRun: {
      findUnique: vi.fn().mockResolvedValue(run),
      update: vi.fn().mockResolvedValue(run),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-id' }) },
    vendor: {
      findUnique: vi.fn(async (args: { where: Record<string, unknown> }) =>
        'taxIdentifier' in args.where ? null : existingVendor,
      ),
      create: vi.fn().mockResolvedValue({ id: 'vendor-id' }),
    },
    purchaseOrder: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({
        id: 'purchase-order-id',
        vendorId: 'vendor-id',
        orderNumber: 'PO-100',
      }),
    },
    purchaseOrderItem: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({
        id: 'purchase-order-item-id',
        lineNumber: 1,
      }),
    },
    purchaseOrderItemBalance: { upsert: vi.fn().mockResolvedValue({}) },
    invoice: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'invoice-id' }),
    },
    invoiceItem: { create: invoiceItemCreate },
    goodsReceipt: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'goods-receipt-id' }),
    },
    goodsReceiptItem: {
      create: vi.fn().mockResolvedValue({ id: 'goods-receipt-item-id' }),
      groupBy: vi.fn().mockResolvedValue([]),
    },
  };
}

async function createService(
  transactions: object[],
): Promise<EtlPersistenceService> {
  const prisma = {
    $transaction: vi.fn(
      (callback: (transaction: object) => Promise<unknown>) => {
        const transaction = transactions.shift();
        if (!transaction) {
          throw new Error('Unexpected transaction request in test.');
        }
        return callback(transaction);
      },
    ),
  };
  const moduleRef = await Test.createTestingModule({
    providers: [
      EtlPersistenceService,
      { provide: PrismaService, useValue: prisma },
    ],
  }).compile();
  return moduleRef.get(EtlPersistenceService);
}

function validatedBundle(options?: Parameters<typeof createEtlBundle>[0]) {
  return validateEtlBundle(createEtlBundle(options));
}

describe('EtlPersistenceService', () => {
  it('keeps absent invoice purchase-order references empty in scenario fixtures', () => {
    const bundle = validatedBundle({ scenarioId: 'optional-po-reference' });

    expect(bundle.records.invoices[0]).toMatchObject({
      purchaseOrderSourceSystem: '',
      purchaseOrderExternalId: '',
      purchaseOrderNumber: '',
    });
    expect(bundle.records.invoiceItems[0]).toMatchObject({
      purchaseOrderSourceSystem: '',
      purchaseOrderExternalId: '',
      purchaseOrderNumber: '',
      purchaseOrderLineNumber: '',
    });
  });

  it('persists all document types in dependency order with exact Decimal values', async () => {
    const bundle = validatedBundle();
    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle);
    const service = await createService([preparation, business]);

    const result = await service.persist(bundle, actor);

    expect(result).toMatchObject({
      status: 'SUCCEEDED',
      persistence: 'COMPLETED',
      idempotent: false,
      recordsWritten: 7,
    });
    expect(business.vendor.create).toHaveBeenCalledTimes(1);
    expect(business.purchaseOrder.create).toHaveBeenCalledTimes(1);
    const purchaseOrderItemData =
      business.purchaseOrderItem.create.mock.calls[0]?.[0].data;
    expect(purchaseOrderItemData.quantity.toFixed(4)).toBe('1.0000');
    expect(purchaseOrderItemData.unitPrice.toFixed(4)).toBe('10.0000');
    expect(business.invoice.create).toHaveBeenCalledTimes(1);
    expect(business.invoiceItem.create).toHaveBeenCalledTimes(1);
    expect(business.goodsReceipt.create).toHaveBeenCalledTimes(1);
    expect(business.goodsReceiptItem.create).toHaveBeenCalledTimes(1);
    expect(business.etlRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'IMPORTING' }),
      }),
    );
    expect(preparation.etlRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'VALIDATED' }),
      }),
    );
    expect(business.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'ETL_IMPORT_SUCCEEDED' }),
      }),
    );
  });

  it('rejects an impossible timestamp instead of persisting its normalized date', async () => {
    const bundle = validatedBundle();
    const purchaseOrder = bundle.records.purchaseOrders[0];
    if (!purchaseOrder) {
      throw new Error('Expected the ETL fixture to contain a purchase order.');
    }
    purchaseOrder.orderedAt = '2025-02-31T12:00:00Z';

    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle);
    const failureRun = createRun(bundle);
    const failure = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(failureRun),
        update: vi.fn().mockResolvedValue(failureRun),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'failure-audit' }) },
    };
    const service = await createService([preparation, business, failure]);

    await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(business.purchaseOrder.create).not.toHaveBeenCalled();
  });

  it('rejects an incomplete optional purchase-order reference on an invoice', async () => {
    const bundle = validatedBundle({ scenarioId: 'partial-po-reference' });
    const invoice = bundle.records.invoices[0];
    if (!invoice) {
      throw new Error('Expected the ETL fixture to contain an invoice.');
    }
    invoice.purchaseOrderExternalId = 'PO-MISSING-NUMBER';

    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle);
    const failureRun = createRun(bundle);
    const failure = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(failureRun),
        update: vi.fn().mockResolvedValue(failureRun),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'failure-audit' }) },
    };
    const service = await createService([preparation, business, failure]);

    await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(business.invoice.create).not.toHaveBeenCalled();
    expect(failure.etlRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('treats a matching existing vendor as unchanged without updating it', async () => {
    const bundle = validatedBundle();
    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle, {
      existingVendor: {
        id: 'vendor-id',
        sourceSystem: 'ERP',
        externalId: 'V-1',
        name: 'Proveedor Ficticio',
        taxIdentifier: null,
        email: null,
        phone: null,
        address: null,
        city: null,
        countryCode: 'CO',
      },
    });
    const service = await createService([preparation, business]);

    const result = await service.persist(bundle, actor);

    expect(result).toMatchObject({ recordsWritten: 6 });
    expect(business.vendor.create).not.toHaveBeenCalled();
  });

  it('rolls back on a later write error and records FAILED in a separate transaction', async () => {
    const bundle = validatedBundle();
    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle, {
      failOnInvoiceItem: true,
    });
    const failureRun = createRun(bundle);
    const failure = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(failureRun),
        update: vi.fn().mockResolvedValue(failureRun),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'failure-audit' }) },
    };
    const service = await createService([preparation, business, failure]);

    await expect(service.persist(bundle, actor)).rejects.toThrow(
      'simulated persistence failure',
    );
    expect(business.vendor.create).toHaveBeenCalledTimes(1);
    expect(business.purchaseOrder.create).toHaveBeenCalledTimes(1);
    expect(business.invoiceItem.create).toHaveBeenCalledTimes(1);
    expect(failure.etlRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          recordsWritten: 0,
          recordsRejected: 1,
        }),
      }),
    );
    expect(failure.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'ETL_IMPORT_FAILED' }),
      }),
    );
  });

  it('rejects a runId already assigned to a different fingerprint', async () => {
    const bundle = validatedBundle();
    const conflictingRun = {
      ...createRun(bundle),
      metadata: {
        ...createRun(bundle).metadata,
        inputFingerprint: 'f'.repeat(64),
      },
    };
    const preparation = createPreparationTransaction(bundle, conflictingRun);
    const service = await createService([preparation]);

    await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('returns an idempotent response for a completed run without business writes', async () => {
    const bundle = validatedBundle();
    const completedRun = {
      ...createRun(bundle),
      status: 'SUCCEEDED',
      recordsWritten: 7,
      finishedAt: new Date('2025-01-01T00:00:01.000Z'),
      metadata: {
        stage: 'IMPORT_SUCCEEDED',
        runId: bundle.runId,
        contractVersion: '1.1',
        inputFingerprint: bundle.inputFingerprint,
        import: {
          status: 'SUCCEEDED',
          finishedAt: '2025-01-01T00:00:01.000Z',
          recordsProcessed: 7,
          recordsCreated: 7,
          recordsUnchanged: 0,
          conflicts: 0,
          counts: {
            vendors: { created: 1, unchanged: 0 },
            purchaseOrders: { created: 1, unchanged: 0 },
            purchaseOrderItems: { created: 1, unchanged: 0 },
            invoices: { created: 1, unchanged: 0 },
            invoiceItems: { created: 1, unchanged: 0 },
            goodsReceipts: { created: 1, unchanged: 0 },
            goodsReceiptItems: { created: 1, unchanged: 0 },
          },
        },
      },
    };
    const preparation = createPreparationTransaction(bundle, completedRun);
    const service = await createService([preparation]);

    await expect(service.persist(bundle, actor)).resolves.toMatchObject({
      status: 'SUCCEEDED',
      persistence: 'COMPLETED',
      idempotent: true,
      recordsWritten: 7,
      completedAt: '2025-01-01T00:00:01.000Z',
    });
  });

  it('rejects changed vendor data instead of updating an existing business record', async () => {
    const bundle = validatedBundle();
    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle, {
      existingVendor: {
        id: 'vendor-id',
        sourceSystem: 'ERP',
        externalId: 'V-1',
        name: 'Datos distintos',
        taxIdentifier: null,
        email: null,
        phone: null,
        address: null,
        city: null,
        countryCode: 'CO',
      },
    });
    const failureRun = createRun(bundle);
    const failure = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(failureRun),
        update: vi.fn().mockResolvedValue(failureRun),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'failure-audit' }) },
    };
    const service = await createService([preparation, business, failure]);

    await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(business.vendor.create).not.toHaveBeenCalled();
    expect(failure.etlRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('rejects sub-millisecond timestamps rather than silently truncating them', async () => {
    const bundle = validatedBundle();
    const record = bundle.records.purchaseOrders[0];
    record.orderedAt = '2025-01-01T00:00:00.123456Z';
    const preparation = createPreparationTransaction(bundle);
    const business = createBusinessTransaction(bundle);
    const failureRun = createRun(bundle);
    const failure = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      etlRun: {
        findUnique: vi.fn().mockResolvedValue(failureRun),
        update: vi.fn().mockResolvedValue(failureRun),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'failure-audit' }) },
    };
    const service = await createService([preparation, business, failure]);

    await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(business.purchaseOrder.create).not.toHaveBeenCalled();
  });
});
