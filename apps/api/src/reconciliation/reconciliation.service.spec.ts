import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { MatchingEngine } from './matching/matching-engine.js';
import { ReconciliationService } from './reconciliation.service.js';
import { BadRequestException } from '@nestjs/common';

describe('ReconciliationService', () => {
  it('lists invoice choices with only the fields needed by the dashboard', async () => {
    const invoice = {
      id: 'invoice-1',
      invoiceNumber: 'FAC-1001',
      invoiceDate: new Date('2026-03-10T00:00:00.000Z'),
      vendor: { name: 'Proveedor de prueba' },
      purchaseOrder: { orderNumber: 'PO-1' },
    };
    const prismaMock = {
      invoice: {
        findMany: vi.fn().mockResolvedValue([invoice]),
        count: vi.fn().mockResolvedValue(1),
      },
      $transaction: vi.fn((queries: Promise<unknown>[]) =>
        Promise.all(queries),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ReconciliationService,
        MatchingEngine,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    const service = moduleRef.get(ReconciliationService);

    await expect(
      service.listInvoices({ page: 1, pageSize: 10 }),
    ).resolves.toMatchObject({
      data: [{ id: 'invoice-1', invoiceNumber: 'FAC-1001' }],
      pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 },
    });
    expect(prismaMock.invoice.findMany).toHaveBeenCalledWith({
      skip: 0,
      take: 10,
      orderBy: [{ invoiceDate: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        vendor: { select: { name: true } },
        purchaseOrder: { select: { orderNumber: true } },
      },
    });
    expect(prismaMock.invoice.count).toHaveBeenCalledOnce();
    await moduleRef.close();
  });

  it('audits a valid discrepancy review transition', async () => {
    const discrepancy = {
      id: 'discrepancy-1',
      status: 'OPEN',
      reconciliation: {
        invoice: { id: 'invoice-1', invoiceNumber: 'INV-1' },
        purchaseOrder: { id: 'order-1', orderNumber: 'PO-1' },
      },
    };
    const transactionMock = {
      discrepancy: {
        findUnique: vi.fn().mockResolvedValue(discrepancy),
        update: vi.fn().mockResolvedValue({
          ...discrepancy,
          status: 'ACKNOWLEDGED',
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const prismaMock = {
      $transaction: vi.fn(
        async (
          operation: (transaction: typeof transactionMock) => Promise<unknown>,
        ) => operation(transactionMock),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ReconciliationService,
        MatchingEngine,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    const result = await moduleRef
      .get(ReconciliationService)
      .reviewDiscrepancy('discrepancy-1', 'ACKNOWLEDGED', 'analyst-1');

    expect(result).toMatchObject({
      id: 'discrepancy-1',
      status: 'ACKNOWLEDGED',
    });
    expect(transactionMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: 'analyst-1',
          action: 'DISCREPANCY_REVIEWED',
        }),
      }),
    );
    await moduleRef.close();
  });

  it('rejects reopening a resolved discrepancy', async () => {
    const transactionMock = {
      discrepancy: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'discrepancy-1',
          status: 'RESOLVED',
          reconciliation: { invoice: null, purchaseOrder: null },
        }),
        update: vi.fn(),
      },
      auditLog: { create: vi.fn() },
    };
    const prismaMock = {
      $transaction: vi.fn(
        async (
          operation: (transaction: typeof transactionMock) => Promise<unknown>,
        ) => operation(transactionMock),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ReconciliationService,
        MatchingEngine,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();

    await expect(
      moduleRef
        .get(ReconciliationService)
        .reviewDiscrepancy('discrepancy-1', 'ACKNOWLEDGED', 'analyst-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transactionMock.discrepancy.update).not.toHaveBeenCalled();
    await moduleRef.close();
  });

  it('reuses the same reconciliation and discrepancy keys on re-execution', async () => {
    const invoice = {
      id: 'invoice-1',
      vendorId: 'vendor-1',
      purchaseOrderId: 'order-1',
      invoiceNumber: 'FAC-1001',
      invoiceDate: new Date('2026-03-10T00:00:00.000Z'),
      currencyCode: 'COP',
      subtotal: '2400.0000',
      taxAmount: '0.0000',
      totalAmount: '2400.0000',
      items: [
        {
          id: 'invoice-item-1',
          lineNumber: 1,
          description: 'Office paper',
          purchaseOrderItemId: 'order-item-1',
          quantity: '2.0000',
          unitPrice: '1200.0000',
          taxAmount: '0.0000',
          lineTotal: '2400.0000',
        },
      ],
      purchaseOrder: {
        id: 'order-1',
        orderNumber: 'PO-1',
        vendorId: 'vendor-1',
        currencyCode: 'COP',
        items: [
          {
            id: 'order-item-1',
            lineNumber: 1,
            description: 'Office paper',
            quantity: '2.0000',
            unitPrice: '1000.0000',
          },
        ],
      },
    };
    const transactionMock = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      tolerancePolicy: { findMany: vi.fn().mockResolvedValue([]) },
      reconciliationLine: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      reconciliationGoodsReceipt: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      invoice: {
        findUnique: vi.fn().mockResolvedValue(invoice),
        findMany: vi.fn().mockResolvedValue([]),
      },
      goodsReceipt: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'receipt-1',
            vendorId: 'vendor-1',
            receivedAt: new Date('2026-03-10T00:00:00.000Z'),
            items: [
              {
                purchaseOrderItemId: 'order-item-1',
                quantityReceived: '2.0000',
              },
            ],
          },
        ]),
      },
      reconciliation: {
        upsert: vi.fn().mockResolvedValue({ id: 'reconciliation-1' }),
      },
      discrepancy: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({ id: 'discrepancy-1' }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      },
    };
    const prismaMock = {
      $transaction: vi.fn(
        async (
          operation: (transaction: typeof transactionMock) => Promise<unknown>,
        ) => operation(transactionMock),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ReconciliationService,
        MatchingEngine,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    const service = moduleRef.get(ReconciliationService);

    await service.run('invoice-1');
    await service.run('invoice-1');

    expect(transactionMock.reconciliation.upsert).toHaveBeenCalledTimes(2);
    expect(
      transactionMock.reconciliation.upsert.mock.calls[0][0].where,
    ).toEqual(transactionMock.reconciliation.upsert.mock.calls[1][0].where);
    expect(
      transactionMock.reconciliation.upsert.mock.calls[0][0].where
        .sourceSystem_externalId,
    ).toEqual({
      sourceSystem: 'RECONCILIATION_ENGINE',
      externalId: 'invoice:invoice-1',
    });
    expect(transactionMock.discrepancy.upsert).toHaveBeenCalledTimes(2);
    expect(transactionMock.discrepancy.upsert.mock.calls[0][0].where).toEqual(
      transactionMock.discrepancy.upsert.mock.calls[1][0].where,
    );
    expect(transactionMock.auditLog.create).toHaveBeenCalledTimes(2);
    await moduleRef.close();
  });
});
