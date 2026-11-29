import { Test } from '@nestjs/testing';
import { EtlService } from '../etl/etl.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardService } from './dashboard.service.js';

describe('DashboardService', () => {
  it('counts each invoice by its latest completed reconciliation', async () => {
    const prismaMock = {
      invoice: { count: vi.fn().mockResolvedValue(7) },
      reconciliation: {
        findMany: vi.fn().mockResolvedValue([
          { invoiceId: 'invoice-1', status: 'MATCHED' },
          { invoiceId: 'invoice-1', status: 'REVIEW_REQUIRED' },
          { invoiceId: 'invoice-2', status: 'REVIEW_REQUIRED' },
          { invoiceId: 'invoice-3', status: 'DISCREPANCY' },
        ]),
      },
      discrepancy: { count: vi.fn().mockResolvedValue(3) },
    };
    const etlServiceMock = {
      listRuns: vi.fn().mockResolvedValue({
        data: [
          {
            id: 'run-1',
            runId: null,
            status: 'SUCCEEDED',
            stage: null,
            startedAt: new Date('2026-03-10T12:00:00.000Z'),
            finishedAt: null,
            recordsRead: 4,
            recordsWritten: 3,
            recordsRejected: 1,
          },
        ],
        pagination: {
          page: 1,
          pageSize: 6,
          totalItems: 1,
          totalPages: 1,
        },
      }),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: EtlService, useValue: etlServiceMock },
      ],
    }).compile();

    const summary = await moduleRef.get(DashboardService).getSummary();

    expect(summary).toEqual({
      totalInvoices: 7,
      reconciledInvoices: 1,
      pendingReviewInvoices: 1,
      openDiscrepancies: 3,
      latestEtlRuns: [
        {
          id: 'run-1',
          runId: null,
          status: 'SUCCEEDED',
          stage: null,
          startedAt: '2026-03-10T12:00:00.000Z',
          finishedAt: null,
          recordsRead: 4,
          recordsWritten: 3,
          recordsRejected: 1,
        },
      ],
    });
    expect(prismaMock.reconciliation.findMany).toHaveBeenCalledWith({
      where: { reconciledAt: { not: null } },
      orderBy: [
        { reconciledAt: 'desc' },
        { updatedAt: 'desc' },
        { id: 'desc' },
      ],
      select: { invoiceId: true, status: true },
    });
    expect(etlServiceMock.listRuns).toHaveBeenCalledWith({
      page: 1,
      pageSize: 6,
    });
    await moduleRef.close();
  });
});
