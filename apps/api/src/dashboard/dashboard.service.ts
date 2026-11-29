import { Injectable } from '@nestjs/common';
import { EtlService } from '../etl/etl.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  DashboardEtlRunDto,
  DashboardSummaryDto,
} from './dashboard-summary.dto.js';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly etlService: EtlService,
  ) {}

  async getSummary(): Promise<DashboardSummaryDto> {
    const [totalInvoices, reconciliations, openDiscrepancies, etlRuns] =
      await Promise.all([
        this.prisma.invoice.count(),
        this.prisma.reconciliation.findMany({
          where: { reconciledAt: { not: null } },
          orderBy: [
            { reconciledAt: 'desc' },
            { updatedAt: 'desc' },
            { id: 'desc' },
          ],
          select: { invoiceId: true, status: true },
        }),
        this.prisma.discrepancy.count({ where: { status: 'OPEN' } }),
        this.etlService.listRuns({ page: 1, pageSize: 6 }),
      ]);

    const latestStatusByInvoice = new Map<string, string>();
    for (const reconciliation of reconciliations) {
      if (!latestStatusByInvoice.has(reconciliation.invoiceId)) {
        latestStatusByInvoice.set(
          reconciliation.invoiceId,
          reconciliation.status,
        );
      }
    }

    const latestStatuses = [...latestStatusByInvoice.values()];
    return {
      totalInvoices,
      reconciledInvoices: latestStatuses.filter(
        (status) => status === 'MATCHED',
      ).length,
      pendingReviewInvoices: latestStatuses.filter(
        (status) => status === 'REVIEW_REQUIRED',
      ).length,
      openDiscrepancies,
      latestEtlRuns: etlRuns.data.map((run): DashboardEtlRunDto => ({
        id: run.id,
        runId: run.runId,
        status: run.status,
        stage: run.stage,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        recordsRead: run.recordsRead,
        recordsWritten: run.recordsWritten,
        recordsRejected: run.recordsRejected,
      })),
    };
  }
}
