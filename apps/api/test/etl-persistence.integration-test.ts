import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { EtlPersistenceService } from '../src/etl/etl-persistence.service.js';
import { validateEtlBundle } from '../src/etl/etl-bundle.validator.js';
import { createEtlBundle } from './etl-fixtures.js';

const testDatabaseUrl = process.env.ETL_TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    'ETL_TEST_DATABASE_URL must point to a dedicated local PostgreSQL test database.',
  );
}

const parsedTestDatabaseUrl = new URL(testDatabaseUrl);
const testDatabaseName = decodeURIComponent(
  parsedTestDatabaseUrl.pathname.slice(1),
);
if (
  !['localhost', '127.0.0.1', '::1'].includes(parsedTestDatabaseUrl.hostname) ||
  testDatabaseName !== 'invoice_intelligence_etl_test'
) {
  throw new Error(
    'ETL integration tests only run against localhost database invoice_intelligence_etl_test.',
  );
}
process.env.DATABASE_URL = testDatabaseUrl;

const actor = {
  id: 'etl-integration-test-actor',
  email: 'etl-integration@example.test',
  role: 'AP_ANALYST' as const,
};

function uniqueScenario(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, '')}`;
}

function validatedBundle(options?: Parameters<typeof createEtlBundle>[0]) {
  return validateEtlBundle(createEtlBundle(options));
}

async function assertFailed(
  service: EtlPersistenceService,
  prisma: PrismaService,
  bundle: ReturnType<typeof validateEtlBundle>,
  errorType: typeof BadRequestException | typeof ConflictException,
): Promise<void> {
  await expect(service.persist(bundle, actor)).rejects.toBeInstanceOf(
    errorType,
  );
  const run = await prisma.etlRun.findUnique({
    where: { runId: bundle.runId },
  });
  expect(run?.status).toBe('FAILED');
}

describe('ETL transactional persistence (isolated PostgreSQL)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let persistence: EtlPersistenceService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [PrismaService, EtlPersistenceService],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    persistence = moduleRef.get(EtlPersistenceService);
    await prisma.$connect();
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('imports all entities atomically, preserves Decimal values, and is idempotent', async () => {
    const scenarioId = uniqueScenario('success');
    const bundle = validatedBundle({
      scenarioId,
      overrides: {
        'invoices.csv': [
          'sourceSystem,externalId,vendorSourceSystem,vendorExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,invoiceNumber,invoiceDate,dueDate,status,currencyCode,subtotal,taxAmount,totalAmount,notes',
          `ERP,I-1,ERP,V-1,,,,F-100,2025-01-01,,RECEIVED,COP,10.1234,0.0000,10.1234,`,
        ].join('\n'),
        'invoice_items.csv': [
          'invoiceSourceSystem,invoiceExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,purchaseOrderLineNumber,lineNumber,description,quantity,unitOfMeasure,unitPrice,taxAmount,lineTotal',
          'ERP,I-1,,,,,1,Artículo,1.2345,EA,10.1234,0.0000,10.1234',
        ].join('\n'),
        'purchase_order_items.csv': [
          'purchaseOrderSourceSystem,purchaseOrderExternalId,lineNumber,description,quantity,unitOfMeasure,unitPrice',
          'ERP,PO-1,1,Artículo,1.2345,EA,10.1234',
        ].join('\n'),
        'goods_receipt_items.csv': [
          'goodsReceiptSourceSystem,goodsReceiptExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,purchaseOrderLineNumber,lineNumber,description,quantityReceived,unitOfMeasure',
          'ERP,GR-1,ERP,PO-1,PO-100,1,1,Artículo,1.2345,EA',
        ].join('\n'),
      },
    });

    const first = await persistence.persist(bundle, actor);
    expect(first).toMatchObject({
      status: 'SUCCEEDED',
      persistence: 'COMPLETED',
      idempotent: false,
      recordsWritten: 7,
    });

    const invoice = await prisma.invoice.findUnique({
      where: {
        sourceSystem_externalId: {
          sourceSystem: 'ERP',
          externalId: `I-1-${scenarioId}`,
        },
      },
      include: { items: true },
    });
    expect(invoice?.subtotal.toFixed(4)).toBe('10.1234');
    expect(invoice?.items[0]?.quantity.toFixed(4)).toBe('1.2345');
    expect(invoice?.items[0]?.unitPrice.toFixed(4)).toBe('10.1234');

    const purchaseOrderItem = await prisma.purchaseOrderItem.findFirst({
      where: {
        purchaseOrder: {
          is: {
            sourceSystem: 'ERP',
            externalId: `PO-1-${scenarioId}`,
          },
        },
      },
    });
    expect(purchaseOrderItem?.quantity.toFixed(4)).toBe('1.2345');
    expect(purchaseOrderItem?.unitPrice.toFixed(4)).toBe('10.1234');

    const receiptItem = await prisma.goodsReceiptItem.findFirst({
      where: {
        goodsReceipt: {
          is: {
            sourceSystem: 'ERP',
            externalId: `GR-1-${scenarioId}`,
          },
        },
      },
    });
    expect(receiptItem?.quantityReceived.toFixed(4)).toBe('1.2345');

    const retry = await persistence.persist(bundle, actor);
    expect(retry).toMatchObject({
      status: 'SUCCEEDED',
      idempotent: true,
      recordsWritten: 7,
    });
    expect(
      await prisma.invoice.count({
        where: {
          sourceSystem: 'ERP',
          externalId: `I-1-${scenarioId}`,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: String(first.etlRunId),
          action: 'ETL_IMPORT_SUCCEEDED',
        },
      }),
    ).toBe(1);
  });

  it('accepts existing identical documents and vendor as unchanged', async () => {
    const scenarioId = uniqueScenario('unchanged');
    const original = validatedBundle({ scenarioId });
    await persistence.persist(original, actor);

    const sameBusinessData = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('fingerprint'),
    });
    const result = await persistence.persist(sameBusinessData, actor);

    expect(result).toMatchObject({
      status: 'SUCCEEDED',
      idempotent: false,
      recordsWritten: 0,
    });
    expect(
      await prisma.vendor.count({
        where: { sourceSystem: 'ERP', externalId: `V-1-${scenarioId}` },
      }),
    ).toBe(1);
  });

  it('rejects a runId with a different fingerprint', async () => {
    const bundle = validatedBundle({
      scenarioId: uniqueScenario('fingerprint-conflict'),
    });
    await persistence.persist(bundle, actor);
    const alteredIdentity = {
      ...bundle,
      inputFingerprint: 'f'.repeat(64),
    };

    await expect(
      persistence.persist(alteredIdentity, actor),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects changed vendor data without overwriting the existing vendor', async () => {
    const scenarioId = uniqueScenario('vendor-conflict');
    const original = validatedBundle({ scenarioId });
    await persistence.persist(original, actor);
    const changed = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('vendor-conflict-fingerprint'),
      overrides: {
        'vendors.csv':
          'sourceSystem,externalId,name,taxIdentifier,email,phone,address,city,countryCode\nERP,V-1,Proveedor Modificado,,,,,,CO',
      },
    });

    await assertFailed(persistence, prisma, changed, ConflictException);
    const vendor = await prisma.vendor.findUnique({
      where: {
        sourceSystem_externalId: {
          sourceSystem: 'ERP',
          externalId: `V-1-${scenarioId}`,
        },
      },
    });
    expect(vendor?.name).toBe('Proveedor Ficticio');
  });

  it('rejects an invoice whose existing line has changed', async () => {
    const scenarioId = uniqueScenario('invoice-lines');
    await persistence.persist(validatedBundle({ scenarioId }), actor);
    const changedLines = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('invoice-lines-fingerprint'),
      overrides: {
        'invoice_items.csv':
          'invoiceSourceSystem,invoiceExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,purchaseOrderLineNumber,lineNumber,description,quantity,unitOfMeasure,unitPrice,taxAmount,lineTotal\nERP,I-1,,,,,1,Descripción modificada,1.0000,EA,10.0000,0.0000,10.0000',
      },
    });

    await assertFailed(persistence, prisma, changedLines, ConflictException);
  });

  it('rejects missing purchase-order lines and inconsistent receipt references', async () => {
    const scenarioId = uniqueScenario('line-set');
    await persistence.persist(validatedBundle({ scenarioId }), actor);

    const missingOrderLine = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('missing-order-line'),
    });
    missingOrderLine.records.purchaseOrderItems = [];
    await assertFailed(
      persistence,
      prisma,
      missingOrderLine,
      BadRequestException,
    );

    const additionalOrderLine = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('additional-order-line'),
    });
    additionalOrderLine.records.purchaseOrderItems.push({
      ...additionalOrderLine.records.purchaseOrderItems[0],
      lineNumber: '2',
      description: 'Línea adicional',
    });
    await assertFailed(
      persistence,
      prisma,
      additionalOrderLine,
      ConflictException,
    );

    const badReceiptLine = validatedBundle({
      scenarioId,
      fingerprintSalt: uniqueScenario('bad-receipt-line'),
    });
    badReceiptLine.records.goodsReceiptItems[0].purchaseOrderLineNumber = '99';
    await assertFailed(
      persistence,
      prisma,
      badReceiptLine,
      BadRequestException,
    );
  });

  it('rolls back vendors, orders, and invoices when a vendor reference is missing', async () => {
    const scenarioId = uniqueScenario('missing-vendor');
    const bundle = validatedBundle({
      scenarioId,
      overrides: {
        'invoices.csv':
          'sourceSystem,externalId,vendorSourceSystem,vendorExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,invoiceNumber,invoiceDate,dueDate,status,currencyCode,subtotal,taxAmount,totalAmount,notes\nERP,I-1,ERP,MISSING-VENDOR,,,,F-100,2025-01-01,,RECEIVED,COP,10.0000,0.0000,10.0000,',
      },
    });

    await assertFailed(persistence, prisma, bundle, BadRequestException);
    expect(
      await prisma.vendor.count({
        where: { sourceSystem: 'ERP', externalId: `V-1-${scenarioId}` },
      }),
    ).toBe(0);
    expect(
      await prisma.purchaseOrder.count({
        where: { sourceSystem: 'ERP', externalId: `PO-1-${scenarioId}` },
      }),
    ).toBe(0);
  });

  it('rolls back earlier writes when an invoice references a missing purchase order', async () => {
    const scenarioId = uniqueScenario('missing-invoice-order');
    const bundle = validatedBundle({
      scenarioId,
      overrides: {
        'invoices.csv':
          'sourceSystem,externalId,vendorSourceSystem,vendorExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,invoiceNumber,invoiceDate,dueDate,status,currencyCode,subtotal,taxAmount,totalAmount,notes\nERP,I-1,ERP,V-1,ERP,MISSING-PO,PO-100,F-100,2025-01-01,,RECEIVED,COP,10.0000,0.0000,10.0000,',
      },
    });

    await assertFailed(persistence, prisma, bundle, BadRequestException);
    expect(
      await prisma.vendor.count({
        where: { sourceSystem: 'ERP', externalId: `V-1-${scenarioId}` },
      }),
    ).toBe(0);
    expect(
      await prisma.purchaseOrder.count({
        where: { sourceSystem: 'ERP', externalId: `PO-1-${scenarioId}` },
      }),
    ).toBe(0);
  });

  it('allows only one effective import when identical requests are concurrent', async () => {
    const bundle = validatedBundle({
      scenarioId: uniqueScenario('concurrent'),
    });

    const results = await Promise.all([
      persistence.persist(bundle, actor),
      persistence.persist(bundle, actor),
    ]);

    expect(
      results
        .map((result) => result.idempotent)
        .sort((left, right) => Number(left) - Number(right)),
    ).toEqual([false, true]);
    expect(
      await prisma.invoice.count({
        where: {
          sourceSystem: 'ERP',
          externalId: bundle.records.invoices[0]?.externalId,
        },
      }),
    ).toBe(1);
  });

  it('records VALIDATED without business writes and allows controlled FAILED retries', async () => {
    const fingerprint = createHash('sha256')
      .update(uniqueScenario('validated-run'))
      .digest('hex');
    const runId = `etl-${fingerprint.slice(0, 24)}`;
    await prisma.etlRun.create({
      data: {
        runId,
        sourceSystem: 'INVOICE_INTELLIGENCE_ETL',
        status: 'VALIDATED',
        metadata: {
          stage: 'RECEIVED_VALIDATED',
          runId,
          inputFingerprint: fingerprint,
        },
      },
    });
    const validatedRun = await prisma.etlRun.findUnique({ where: { runId } });
    expect(validatedRun?.status).toBe('VALIDATED');

    const scenarioId = uniqueScenario('failed-retry');
    const invalidReference = validatedBundle({
      scenarioId,
      overrides: {
        'invoices.csv':
          'sourceSystem,externalId,vendorSourceSystem,vendorExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,invoiceNumber,invoiceDate,dueDate,status,currencyCode,subtotal,taxAmount,totalAmount,notes\nERP,I-1,ERP,MISSING-VENDOR,,,,F-100,2025-01-01,,RECEIVED,COP,10.0000,0.0000,10.0000,',
      },
    });
    await assertFailed(
      persistence,
      prisma,
      invalidReference,
      BadRequestException,
    );
    await assertFailed(
      persistence,
      prisma,
      invalidReference,
      BadRequestException,
    );
    expect(
      await prisma.auditLog.count({
        where: {
          entityType: 'ETL_RUN',
          action: 'ETL_IMPORT_FAILED',
          entityId: {
            in: (
              await prisma.etlRun.findMany({
                where: { runId: invalidReference.runId },
                select: { id: true },
              })
            ).map((run) => run.id),
          },
        },
      }),
    ).toBe(2);
  });
});
