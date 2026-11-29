import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { MatchingEngine } from './matching/matching-engine.js';
import { ReconciliationService } from './reconciliation.service.js';

/** An invoice priced above its order, so the engine reports one finding. */
const invoice = {
  id: 'invoice-1',
  vendorId: 'vendor-1',
  purchaseOrderId: 'order-1',
  invoiceNumber: 'FAC-1001',
  invoiceDate: new Date('2026-03-10T00:00:00.000Z'),
  createdAt: new Date('2026-03-10T10:00:00.000Z'),
  currencyCode: 'COP',
  subtotal: '2400.0000',
  taxAmount: '0.0000',
  totalAmount: '2400.0000',
  taxResolutionStatus: 'CONSISTENT' as const,
  items: [
    {
      id: 'invoice-item-1',
      lineNumber: 1,
      description: 'Office paper',
      productCode: null,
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
        productCode: null,
        taxRate: null,
        quantity: '2.0000',
        unitPrice: '1000.0000',
      },
    ],
  },
};

async function runWithExistingDiscrepancy(
  existing: { id: string; status: string; resolvedById: string | null } | null,
) {
  const transaction = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    tolerancePolicy: { findMany: vi.fn().mockResolvedValue([]) },
    reconciliationLine: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    reconciliationGoodsReceipt: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoice: {
      findUnique: vi.fn().mockResolvedValue(invoice),
      findMany: vi.fn().mockResolvedValue([]),
    },
    goodsReceipt: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'receipt-1',
          receiptNumber: 'REC-1',
          vendorId: 'vendor-1',
          receivedAt: new Date('2026-03-10T00:00:00.000Z'),
          items: [
            {
              purchaseOrderItemId: 'order-item-1',
              quantityReceived: '2.0000',
              quantityRejected: '0.0000',
            },
          ],
        },
      ]),
    },
    reconciliation: {
      upsert: vi.fn().mockResolvedValue({ id: 'reconciliation-1' }),
    },
    discrepancy: {
      findUnique: vi.fn().mockResolvedValue(existing),
      upsert: vi.fn().mockResolvedValue({ id: 'discrepancy-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'audit-1' }) },
  };
  const prisma = {
    $transaction: vi.fn(
      async (operation: (client: typeof transaction) => Promise<unknown>) =>
        operation(transaction),
    ),
  };
  const moduleRef = await Test.createTestingModule({
    providers: [
      ReconciliationService,
      MatchingEngine,
      { provide: PrismaService, useValue: prisma },
    ],
  }).compile();
  await moduleRef
    .get(ReconciliationService)
    .run('invoice-1', { actorId: 'analyst-9', requestId: 'req-1' });
  await moduleRef.close();
  return transaction;
}

describe('discrepancy reopening', () => {
  it('reopens a discrepancy that the engine had closed when it appears again', async () => {
    const transaction = await runWithExistingDiscrepancy({
      id: 'discrepancy-1',
      status: 'RESOLVED',
      resolvedById: null,
    });

    expect(transaction.discrepancy.upsert.mock.calls[0][0].update).toMatchObject({
      status: 'OPEN',
      resolvedAt: null,
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'DISCREPANCY_REOPENED',
          entityId: 'discrepancy-1',
          actorId: 'analyst-9',
          requestId: 'req-1',
        }),
      }),
    );
  });

  it.each([
    ['a false positive', { status: 'FALSE_POSITIVE', resolvedById: 'analyst-1' }],
    ['a discrepancy resolved by an analyst', { status: 'RESOLVED', resolvedById: 'analyst-1' }],
    ['an acknowledged discrepancy', { status: 'ACKNOWLEDGED', resolvedById: null }],
    ['an open discrepancy', { status: 'OPEN', resolvedById: null }],
  ])('leaves %s untouched', async (_label, state) => {
    const transaction = await runWithExistingDiscrepancy({
      id: 'discrepancy-1',
      ...state,
    });
    const update = transaction.discrepancy.upsert.mock.calls[0][0].update;

    expect(update).not.toHaveProperty('status');
    expect(update).not.toHaveProperty('resolvedAt');
    const actions = transaction.auditLog.create.mock.calls.map(
      (call) => call[0].data.action,
    );
    expect(actions).not.toContain('DISCREPANCY_REOPENED');
  });

  it('creates new discrepancies as OPEN with their finding code', async () => {
    const transaction = await runWithExistingDiscrepancy(null);
    const call = transaction.discrepancy.upsert.mock.calls[0][0];

    expect(call.create).toMatchObject({
      status: 'OPEN',
      code: 'PRICE_MISMATCH',
    });
    expect(call.update).not.toHaveProperty('status');
  });

  it('records the actor and request on the reconciliation audit entry', async () => {
    const transaction = await runWithExistingDiscrepancy(null);

    expect(transaction.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'RECONCILIATION_RUN',
          actorId: 'analyst-9',
          requestId: 'req-1',
          afterState: expect.objectContaining({
            matchStatus: 'DISCREPANCY',
            engineVersion: '2.0.0',
          }),
        }),
      }),
    );
  });

  it('stores per-line evidence and the receipts that were considered', async () => {
    const transaction = await runWithExistingDiscrepancy(null);

    expect(transaction.reconciliationLine.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          reconciliationId: 'reconciliation-1',
          invoiceItemId: 'invoice-item-1',
          purchaseOrderItemId: 'order-item-1',
          identificationMethod: 'EXPLICIT',
          lineStatus: 'DISCREPANCY',
        }),
      ],
    });
    expect(transaction.reconciliationGoodsReceipt.createMany).toHaveBeenCalledWith({
      data: [{ reconciliationId: 'reconciliation-1', goodsReceiptId: 'receipt-1' }],
    });
  });

  it('locks the purchase order before reading the invoice', async () => {
    const transaction = await runWithExistingDiscrepancy(null);

    expect(transaction.$queryRaw).toHaveBeenCalledTimes(1);
    const lockOrder = transaction.$queryRaw.mock.invocationCallOrder[0];
    const readOrder = transaction.invoice.findUnique.mock.invocationCallOrder;
    // The first findUnique reads only the purchaseOrderId; the full read is
    // the one that must follow the lock.
    expect(readOrder[0]).toBeLessThan(lockOrder);
    expect(readOrder[1]).toBeGreaterThan(lockOrder);
  });
});
