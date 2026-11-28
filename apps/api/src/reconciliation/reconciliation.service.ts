import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import type { ReviewableDiscrepancyStatus } from './dto/review-discrepancy.dto.js';
import {
  MatchingEngine,
  type DuplicateInvoiceCandidate,
  type GoodsReceiptForMatching,
  type InvoiceForMatching,
  type MatchingFinding,
  type MatchingInput,
  type MatchingResult,
  type PurchaseOrderForMatching,
} from './matching/matching-engine.js';
import {
  serializeDiscrepancy,
  serializeFinding,
} from './discrepancy-response.js';

const RECONCILIATION_SOURCE = 'RECONCILIATION_ENGINE';

function pagination(page: number, pageSize: number, totalItems: number) {
  return {
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
}

function toInputJsonValue(
  value: unknown,
  path = '$',
): Prisma.InputJsonValue | null {
  if (value === null) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      toInputJsonValue(entry, `${path}[${index}]`),
    );
  }
  if (typeof value === 'object') {
    const record: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) {
        throw new TypeError(`Undefined JSON property at ${path}.${key}.`);
      }
      record[key] = toInputJsonValue(entry, `${path}.${key}`);
    }
    return record;
  }
  throw new TypeError('Value cannot be represented as JSON.');
}

function toInputJsonObject(
  value: Record<string, unknown>,
): Prisma.InputJsonObject {
  const record: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      throw new TypeError(`Undefined JSON property at $.${key}.`);
    }
    record[key] = toInputJsonValue(entry);
  }
  return record;
}

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matchingEngine: MatchingEngine,
  ) {}

  async run(invoiceId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const invoice = await transaction.invoice.findUnique({
        where: { id: invoiceId },
        include: {
          items: { orderBy: { lineNumber: 'asc' } },
          purchaseOrder: {
            include: { items: { orderBy: { lineNumber: 'asc' } } },
          },
        },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }

      const goodsReceipts = invoice.purchaseOrderId
        ? await transaction.goodsReceipt.findMany({
            where: {
              purchaseOrderId: invoice.purchaseOrderId,
              status: 'RECEIVED',
            },
            include: { items: true },
            orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
          })
        : [];

      const duplicateInvoices = await transaction.invoice.findMany({
        where: {
          id: { not: invoice.id },
          vendorId: invoice.vendorId,
          invoiceDate: invoice.invoiceDate,
          currencyCode: invoice.currencyCode,
          totalAmount: invoice.totalAmount,
        },
        select: {
          id: true,
          vendorId: true,
          invoiceNumber: true,
          invoiceDate: true,
          currencyCode: true,
          totalAmount: true,
        },
      });

      const input: MatchingInput = {
        invoice: this.toMatchingInvoice(invoice),
        purchaseOrder: invoice.purchaseOrder
          ? this.toMatchingPurchaseOrder(invoice.purchaseOrder)
          : null,
        goodsReceipts: goodsReceipts.map(
          (receipt): GoodsReceiptForMatching => ({
            id: receipt.id,
            vendorId: receipt.vendorId,
            items: receipt.items.map((item) => ({
              purchaseOrderItemId: item.purchaseOrderItemId,
              quantityReceived: item.quantityReceived.toString(),
            })),
          }),
        ),
        duplicateCandidates: duplicateInvoices.map(
          (candidate): DuplicateInvoiceCandidate => ({
            id: candidate.id,
            vendorId: candidate.vendorId,
            invoiceNumber: candidate.invoiceNumber,
            invoiceDate: candidate.invoiceDate.toISOString(),
            currencyCode: candidate.currencyCode,
            totalAmount: candidate.totalAmount.toString(),
          }),
        ),
      };
      const result = this.matchingEngine.match(input);
      const executionTime = new Date();
      const receiptIds = goodsReceipts.map((receipt) => receipt.id);
      const references = {
        invoice: { id: invoice.id, invoiceNumber: invoice.invoiceNumber },
        purchaseOrder: invoice.purchaseOrder
          ? {
              id: invoice.purchaseOrder.id,
              orderNumber: invoice.purchaseOrder.orderNumber,
            }
          : null,
      };
      const serializedResult = toInputJsonObject({
        outcome: result.outcome,
        findings: result.findings.map((finding) =>
          serializeFinding(finding, references),
        ),
        observations: result.observations.map((observation) => ({
          code: observation.code,
          description: observation.description,
          details: observation.details,
        })),
        goodsReceiptIds: receiptIds,
      });
      const databaseStatus = this.toDatabaseStatus(result);
      const summary = this.summary(result);
      const reconciliation = await transaction.reconciliation.upsert({
        where: {
          sourceSystem_externalId: {
            sourceSystem: RECONCILIATION_SOURCE,
            externalId: `invoice:${invoice.id}`,
          },
        },
        create: {
          invoiceId: invoice.id,
          purchaseOrderId: invoice.purchaseOrderId,
          goodsReceiptId: receiptIds[0] ?? null,
          status: databaseStatus,
          sourceSystem: RECONCILIATION_SOURCE,
          externalId: `invoice:${invoice.id}`,
          summary,
          details: serializedResult,
          reconciledAt: executionTime,
        },
        update: {
          purchaseOrderId: invoice.purchaseOrderId,
          goodsReceiptId: receiptIds[0] ?? null,
          status: databaseStatus,
          summary,
          details: serializedResult,
          reconciledAt: executionTime,
        },
      });

      const currentExternalIds = result.findings.map(
        (finding) => `${reconciliation.id}:${finding.key}`,
      );
      for (const finding of result.findings) {
        await this.upsertDiscrepancy(transaction, reconciliation.id, finding);
      }
      await transaction.discrepancy.updateMany({
        where: {
          reconciliationId: reconciliation.id,
          sourceSystem: RECONCILIATION_SOURCE,
          status: 'OPEN',
          ...(currentExternalIds.length > 0
            ? { externalId: { notIn: currentExternalIds } }
            : {}),
        },
        data: { status: 'RESOLVED', resolvedAt: executionTime },
      });

      await transaction.auditLog.create({
        data: {
          action: 'RECONCILIATION_RUN',
          entityType: 'Reconciliation',
          entityId: reconciliation.id,
          afterState: {
            invoiceId: invoice.id,
            outcome: result.outcome,
            databaseStatus,
            findingCount: result.findings.length,
            executedAt: executionTime.toISOString(),
          },
        },
      });

      return {
        ...reconciliation,
        outcome: result.outcome,
        result: serializedResult,
      };
    });
  }

  async list(query: PaginationQueryDto) {
    const skip = (query.page - 1) * query.pageSize;
    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.reconciliation.findMany({
        skip,
        take: query.pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          invoice: {
            select: { id: true, invoiceNumber: true, vendorId: true },
          },
          purchaseOrder: {
            select: { id: true, orderNumber: true },
          },
          discrepancies: {
            where: { status: 'OPEN' },
          },
        },
      }),
      this.prisma.reconciliation.count(),
    ]);
    return {
      data: data.map((reconciliation) => ({
        ...reconciliation,
        discrepancies: reconciliation.discrepancies.map((discrepancy) =>
          serializeDiscrepancy(discrepancy, {
            invoice: reconciliation.invoice,
            purchaseOrder: reconciliation.purchaseOrder,
          }),
        ),
      })),
      pagination: pagination(query.page, query.pageSize, totalItems),
    };
  }

  async getById(id: string) {
    const reconciliation = await this.prisma.reconciliation.findUnique({
      where: { id },
      include: {
        invoice: { include: { items: { orderBy: { lineNumber: 'asc' } } } },
        purchaseOrder: {
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        },
        goodsReceipt: { include: { items: true } },
        discrepancies: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!reconciliation) {
      throw new NotFoundException('Reconciliation not found.');
    }
    return {
      ...reconciliation,
      discrepancies: reconciliation.discrepancies.map((discrepancy) =>
        serializeDiscrepancy(discrepancy, {
          invoice: reconciliation.invoice,
          purchaseOrder: reconciliation.purchaseOrder,
        }),
      ),
    };
  }

  async listByInvoice(invoiceId: string, query: PaginationQueryDto) {
    const skip = (query.page - 1) * query.pageSize;
    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.reconciliation.findMany({
        where: { invoiceId },
        skip,
        take: query.pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          invoice: {
            select: { id: true, invoiceNumber: true, vendorId: true },
          },
          purchaseOrder: {
            select: { id: true, orderNumber: true },
          },
          discrepancies: {
            where: { status: 'OPEN' },
          },
        },
      }),
      this.prisma.reconciliation.count({ where: { invoiceId } }),
    ]);
    return {
      data: data.map((reconciliation) => ({
        ...reconciliation,
        discrepancies: reconciliation.discrepancies.map((discrepancy) =>
          serializeDiscrepancy(discrepancy, {
            invoice: reconciliation.invoice,
            purchaseOrder: reconciliation.purchaseOrder,
          }),
        ),
      })),
      pagination: pagination(query.page, query.pageSize, totalItems),
    };
  }

  async listDiscrepancies(query: PaginationQueryDto) {
    const skip = (query.page - 1) * query.pageSize;
    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.discrepancy.findMany({
        skip,
        take: query.pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          reconciliation: {
            select: {
              id: true,
              invoiceId: true,
              status: true,
              reconciledAt: true,
              invoice: {
                select: { id: true, invoiceNumber: true, vendorId: true },
              },
              purchaseOrder: {
                select: { id: true, orderNumber: true },
              },
            },
          },
        },
      }),
      this.prisma.discrepancy.count(),
    ]);
    return {
      data: data.map((discrepancy) =>
        serializeDiscrepancy(discrepancy, {
          invoice: discrepancy.reconciliation?.invoice ?? null,
          purchaseOrder: discrepancy.reconciliation?.purchaseOrder ?? null,
        }),
      ),
      pagination: pagination(query.page, query.pageSize, totalItems),
    };
  }

  async getDiscrepancyById(id: string) {
    const discrepancy = await this.prisma.discrepancy.findUnique({
      where: { id },
      include: {
        reconciliation: {
          include: {
            invoice: true,
            purchaseOrder: true,
          },
        },
      },
    });
    if (!discrepancy) {
      throw new NotFoundException('Discrepancy not found.');
    }
    return serializeDiscrepancy(discrepancy, {
      invoice: discrepancy.reconciliation?.invoice ?? null,
      purchaseOrder: discrepancy.reconciliation?.purchaseOrder ?? null,
    });
  }

  async reviewDiscrepancy(
    id: string,
    status: ReviewableDiscrepancyStatus,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const current = await transaction.discrepancy.findUnique({
        where: { id },
        include: {
          reconciliation: {
            include: { invoice: true, purchaseOrder: true },
          },
        },
      });
      if (!current) {
        throw new NotFoundException('Discrepancy not found.');
      }
      if (current.status === status) {
        return serializeDiscrepancy(current, {
          invoice: current.reconciliation?.invoice ?? null,
          purchaseOrder: current.reconciliation?.purchaseOrder ?? null,
        });
      }

      const allowedTransitions: Record<string, readonly string[]> = {
        OPEN: ['ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE'],
        ACKNOWLEDGED: ['RESOLVED', 'FALSE_POSITIVE'],
      };
      if (!allowedTransitions[current.status]?.includes(status)) {
        throw new BadRequestException(
          `Discrepancy cannot transition from ${current.status} to ${status}.`,
        );
      }

      const reviewedAt = new Date();
      const updated = await transaction.discrepancy.update({
        where: { id },
        data: {
          status,
          resolvedAt:
            status === 'RESOLVED' || status === 'FALSE_POSITIVE'
              ? reviewedAt
              : null,
        },
        include: {
          reconciliation: {
            include: { invoice: true, purchaseOrder: true },
          },
        },
      });
      await transaction.auditLog.create({
        data: {
          actorId,
          action: 'DISCREPANCY_REVIEWED',
          entityType: 'Discrepancy',
          entityId: id,
          beforeState: { status: current.status },
          afterState: { status, reviewedAt: reviewedAt.toISOString() },
        },
      });

      return serializeDiscrepancy(updated, {
        invoice: updated.reconciliation?.invoice ?? null,
        purchaseOrder: updated.reconciliation?.purchaseOrder ?? null,
      });
    });
  }

  private async upsertDiscrepancy(
    transaction: Prisma.TransactionClient,
    reconciliationId: string,
    finding: MatchingFinding,
  ): Promise<void> {
    const externalId = `${reconciliationId}:${finding.key}`;
    await transaction.discrepancy.upsert({
      where: {
        sourceSystem_externalId: {
          sourceSystem: RECONCILIATION_SOURCE,
          externalId,
        },
      },
      create: {
        reconciliationId,
        type: finding.type,
        severity: finding.severity,
        status: 'OPEN',
        description: finding.description,
        amountDifference: finding.amountDifference ?? undefined,
        currencyCode: finding.currencyCode,
        sourceSystem: RECONCILIATION_SOURCE,
        externalId,
        details: {
          key: finding.key,
          code: finding.code,
          category: finding.category,
          values: finding.details,
        },
      },
      update: {
        reconciliationId,
        type: finding.type,
        severity: finding.severity,
        description: finding.description,
        amountDifference: finding.amountDifference ?? null,
        currencyCode: finding.currencyCode,
        details: {
          key: finding.key,
          code: finding.code,
          category: finding.category,
          values: finding.details,
        },
      },
    });
  }

  private toDatabaseStatus(result: MatchingResult) {
    switch (result.outcome) {
      case 'MATCHED':
        return 'MATCHED' as const;
      case 'PENDING_REVIEW':
        return 'REVIEW_REQUIRED' as const;
      case 'MISMATCH':
      case 'DUPLICATE':
        return 'DISCREPANCY' as const;
    }
  }

  private summary(result: MatchingResult): string {
    if (result.outcome === 'MATCHED') {
      return 'Invoice, purchase order, and received quantities are consistent.';
    }
    return `${result.outcome}: ${result.findings
      .map((finding) => finding.description)
      .join(' ')}`;
  }

  private toMatchingInvoice(invoice: {
    id: string;
    vendorId: string;
    purchaseOrderId: string | null;
    invoiceNumber: string;
    invoiceDate: Date;
    currencyCode: string;
    subtotal: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    items: Array<{
      id: string;
      lineNumber: number;
      description: string;
      purchaseOrderItemId: string | null;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      taxAmount: Prisma.Decimal;
      lineTotal: Prisma.Decimal;
    }>;
  }): InvoiceForMatching {
    return {
      id: invoice.id,
      vendorId: invoice.vendorId,
      purchaseOrderId: invoice.purchaseOrderId,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate.toISOString(),
      currencyCode: invoice.currencyCode,
      subtotal: invoice.subtotal.toString(),
      taxAmount: invoice.taxAmount.toString(),
      totalAmount: invoice.totalAmount.toString(),
      items: invoice.items.map((item) => ({
        id: item.id,
        lineNumber: item.lineNumber,
        description: item.description,
        purchaseOrderItemId: item.purchaseOrderItemId,
        quantity: item.quantity.toString(),
        unitPrice: item.unitPrice.toString(),
        taxAmount: item.taxAmount.toString(),
        lineTotal: item.lineTotal.toString(),
      })),
    };
  }

  private toMatchingPurchaseOrder(purchaseOrder: {
    id: string;
    vendorId: string;
    currencyCode: string;
    items: Array<{
      id: string;
      lineNumber: number;
      description: string;
      quantity: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
    }>;
  }): PurchaseOrderForMatching {
    return {
      id: purchaseOrder.id,
      vendorId: purchaseOrder.vendorId,
      currencyCode: purchaseOrder.currencyCode,
      items: purchaseOrder.items.map((item) => ({
        id: item.id,
        lineNumber: item.lineNumber,
        description: item.description,
        quantity: item.quantity.toString(),
        unitPrice: item.unitPrice.toString(),
      })),
    };
  }
}
