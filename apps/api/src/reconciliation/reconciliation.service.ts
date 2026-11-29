import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { lockPurchaseOrder } from '../common/locks.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import type { ReviewableDiscrepancyStatus } from './dto/review-discrepancy.dto.js';
import {
  MatchingEngine,
  ZERO_TOLERANCE_POLICY,
  type DuplicateInvoiceCandidate,
  type GoodsReceiptForMatching,
  type InvoiceForMatching,
  type MatchingFinding,
  type MatchingInput,
  type MatchingResult,
  type OtherInvoiceForMatching,
  type PurchaseOrderForMatching,
  type TolerancePolicyForMatching,
} from './matching/matching-engine.js';
import {
  serializeDiscrepancy,
  serializeFinding,
} from './discrepancy-response.js';

const RECONCILIATION_SOURCE = 'RECONCILIATION_ENGINE';

export interface ReconciliationRunContext {
  actorId?: string | null;
  requestId?: string | null;
}

interface PolicyRow {
  id: string;
  name: string;
  currencyCode: string | null;
  vendorId: string | null;
  pricePercent: Prisma.Decimal;
  priceAbsolute: Prisma.Decimal;
  quantityPercent: Prisma.Decimal;
  quantityAbsolute: Prisma.Decimal;
  taxAbsolute: Prisma.Decimal;
  totalAbsolute: Prisma.Decimal;
}

/**
 * The most specific active policy wins: vendor and currency, then vendor, then
 * currency, then the global one. Without any row the engine runs with zero
 * tolerance (DEFAULT v1); no tolerance is ever assumed.
 */
function selectTolerancePolicy(
  policies: PolicyRow[],
  vendorId: string,
  currencyCode: string,
): TolerancePolicyForMatching {
  const currency = currencyCode.trim().toUpperCase();
  const matches = (policy: PolicyRow) =>
    (policy.vendorId === null || policy.vendorId === vendorId) &&
    (policy.currencyCode === null ||
      policy.currencyCode.trim().toUpperCase() === currency);
  const specificity = (policy: PolicyRow) =>
    (policy.vendorId ? 2 : 0) + (policy.currencyCode ? 1 : 0);
  const selected = policies
    .filter(matches)
    .sort((left, right) => specificity(right) - specificity(left))[0];
  if (!selected) {
    return ZERO_TOLERANCE_POLICY;
  }
  return {
    id: selected.id,
    name: selected.name,
    pricePercent: selected.pricePercent.toString(),
    priceAbsolute: selected.priceAbsolute.toString(),
    quantityPercent: selected.quantityPercent.toString(),
    quantityAbsolute: selected.quantityAbsolute.toString(),
    taxAbsolute: selected.taxAbsolute.toString(),
    totalAbsolute: selected.totalAbsolute.toString(),
  };
}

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

  async run(invoiceId: string, context: ReconciliationRunContext = {}) {
    return this.prisma.$transaction(async (transaction) => {
      // Serialise with receipts, invoice association and other runs on the
      // same order BEFORE reading anything they could change.
      const head = await transaction.invoice.findUnique({
        where: { id: invoiceId },
        select: { purchaseOrderId: true },
      });
      if (head?.purchaseOrderId) {
        await lockPurchaseOrder(transaction, head.purchaseOrderId);
      }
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

      const policies = await transaction.tolerancePolicy.findMany({
        where: { isActive: true },
        orderBy: [{ version: 'desc' }, { id: 'asc' }],
      });
      const policy = selectTolerancePolicy(
        policies,
        invoice.vendorId,
        invoice.currencyCode,
      );
      const otherInvoices: OtherInvoiceForMatching[] = invoice.purchaseOrderId
        ? (
            await transaction.invoice.findMany({
              where: {
                purchaseOrderId: invoice.purchaseOrderId,
                id: { not: invoice.id },
                status: { not: 'REJECTED' },
                // An invoice from another vendor or in another currency is a
                // discrepancy of its own; it does not use up this order.
                vendorId: invoice.vendorId,
                currencyCode: invoice.currencyCode,
              },
              select: {
                id: true,
                invoiceDate: true,
                createdAt: true,
                items: { orderBy: { lineNumber: 'asc' } },
              },
            })
          ).map((other) => ({
            id: other.id,
            invoiceDate: other.invoiceDate.toISOString(),
            createdAt: other.createdAt.toISOString(),
            items: other.items.map((item) => ({
              id: item.id,
              lineNumber: item.lineNumber,
              description: item.description,
              productCode: item.productCode,
              purchaseOrderItemId: item.purchaseOrderItemId,
              quantity: item.quantity.toString(),
              unitPrice: item.unitPrice.toString(),
              taxAmount: item.taxAmount.toString(),
              lineTotal: item.lineTotal.toString(),
            })),
          }))
        : [];

      const input: MatchingInput = {
        policy,
        otherInvoices,
        invoice: this.toMatchingInvoice(invoice),
        purchaseOrder: invoice.purchaseOrder
          ? this.toMatchingPurchaseOrder(invoice.purchaseOrder)
          : null,
        goodsReceipts: goodsReceipts.map(
          (receipt): GoodsReceiptForMatching => ({
            id: receipt.id,
            receiptNumber: receipt.receiptNumber,
            vendorId: receipt.vendorId,
            items: receipt.items.map((item) => ({
              purchaseOrderItemId: item.purchaseOrderItemId,
              quantityReceived: item.quantityReceived.toString(),
              quantityRejected: item.quantityRejected?.toString(),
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
        matchStatus: result.matchStatus,
        engineVersion: result.engineVersion,
        tolerancePolicy: { id: policy.id ?? null, name: policy.name ?? null },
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
          tolerancePolicyId: policy.id ?? null,
          matchStatus: result.matchStatus,
          engineVersion: result.engineVersion,
          runById: context.actorId ?? null,
        },
        update: {
          purchaseOrderId: invoice.purchaseOrderId,
          goodsReceiptId: receiptIds[0] ?? null,
          status: databaseStatus,
          summary,
          details: serializedResult,
          reconciledAt: executionTime,
          tolerancePolicyId: policy.id ?? null,
          matchStatus: result.matchStatus,
          engineVersion: result.engineVersion,
          runById: context.actorId ?? null,
        },
      });

      // Evidence of this run replaces the evidence of the previous one.
      await transaction.reconciliationLine.deleteMany({
        where: { reconciliationId: reconciliation.id },
      });
      if (result.lines.length > 0) {
        await transaction.reconciliationLine.createMany({
          data: result.lines.map((line) => ({
            reconciliationId: reconciliation.id,
            invoiceItemId: line.invoiceItemId,
            purchaseOrderItemId: line.purchaseOrderItemId,
            lineNumber: line.lineNumber,
            identificationMethod: line.identificationMethod,
            lineStatus: line.lineStatus,
            evidence: toInputJsonObject({ ...line }),
          })),
        });
      }
      await transaction.reconciliationGoodsReceipt.deleteMany({
        where: { reconciliationId: reconciliation.id },
      });
      if (receiptIds.length > 0) {
        await transaction.reconciliationGoodsReceipt.createMany({
          data: receiptIds.map((goodsReceiptId) => ({
            reconciliationId: reconciliation.id,
            goodsReceiptId,
          })),
        });
      }

      const currentExternalIds = result.findings.map(
        (finding) => `${reconciliation.id}:${finding.key}`,
      );
      for (const finding of result.findings) {
        await this.upsertDiscrepancy(
          transaction,
          reconciliation.id,
          finding,
          context,
        );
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
          actorId: context.actorId ?? null,
          requestId: context.requestId ?? null,
          action: 'RECONCILIATION_RUN',
          entityType: 'Reconciliation',
          entityId: reconciliation.id,
          afterState: {
            invoiceId: invoice.id,
            outcome: result.outcome,
            matchStatus: result.matchStatus,
            databaseStatus,
            findingCount: result.findings.length,
            tolerancePolicyId: policy.id ?? null,
            engineVersion: result.engineVersion,
            executedAt: executionTime.toISOString(),
          },
        },
      });

      return {
        ...reconciliation,
        outcome: result.outcome,
        matchStatus: result.matchStatus,
        lines: result.lines,
        result: serializedResult,
      };
    });
  }

  async listInvoices(query: PaginationQueryDto) {
    const skip = (query.page - 1) * query.pageSize;
    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        skip,
        take: query.pageSize,
        orderBy: [{ invoiceDate: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          invoiceNumber: true,
          invoiceDate: true,
          vendor: { select: { name: true } },
          purchaseOrder: { select: { orderNumber: true } },
        },
      }),
      this.prisma.invoice.count(),
    ]);
    return {
      data,
      pagination: pagination(query.page, query.pageSize, totalItems),
    };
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
          // A person closed it: the engine must never reopen this decision.
          resolvedById:
            status === 'RESOLVED' || status === 'FALSE_POSITIVE'
              ? actorId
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
    context: ReconciliationRunContext = {},
  ): Promise<void> {
    const externalId = `${reconciliationId}:${finding.key}`;
    const existing = await transaction.discrepancy.findUnique({
      where: {
        sourceSystem_externalId: {
          sourceSystem: RECONCILIATION_SOURCE,
          externalId,
        },
      },
      select: { id: true, status: true, resolvedById: true },
    });
    // Reopen only what the engine itself closed. Decisions taken by an analyst
    // (RESOLVED with an author, FALSE_POSITIVE) and acknowledgements stay.
    const reopen =
      existing?.status === 'RESOLVED' && !existing.resolvedById;
    if (existing && reopen) {
      await transaction.auditLog.create({
        data: {
          actorId: context.actorId ?? null,
          requestId: context.requestId ?? null,
          action: 'DISCREPANCY_REOPENED',
          entityType: 'Discrepancy',
          entityId: existing.id,
          beforeState: { status: 'RESOLVED' },
          afterState: { status: 'OPEN', code: finding.code },
        },
      });
    }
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
        code: finding.code,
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
        code: finding.code,
        ...(reopen ? { status: 'OPEN' as const, resolvedAt: null } : {}),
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
    createdAt?: Date;
    taxResolutionStatus?: 'CONSISTENT' | 'NEEDS_REVIEW';
    currencyCode: string;
    subtotal: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    items: Array<{
      id: string;
      lineNumber: number;
      description: string;
      productCode?: string | null;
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
      createdAt: invoice.createdAt?.toISOString(),
      taxResolutionStatus: invoice.taxResolutionStatus,
      currencyCode: invoice.currencyCode,
      subtotal: invoice.subtotal.toString(),
      taxAmount: invoice.taxAmount.toString(),
      totalAmount: invoice.totalAmount.toString(),
      items: invoice.items.map((item) => ({
        id: item.id,
        lineNumber: item.lineNumber,
        description: item.description,
        productCode: item.productCode ?? null,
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
      productCode?: string | null;
      taxRate?: Prisma.Decimal | null;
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
        productCode: item.productCode ?? null,
        taxRate: item.taxRate?.toString() ?? null,
        quantity: item.quantity.toString(),
        unitPrice: item.unitPrice.toString(),
      })),
    };
  }

  /**
   * Evidence of one reconciliation: per invoice line, the quantities, prices,
   * tax and amounts that were compared, how the line was identified, and the
   * goods receipts that were considered.
   */
  async getEvidence(id: string) {
    const reconciliation = await this.prisma.reconciliation.findUnique({
      where: { id },
      include: {
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            vendorId: true,
            currencyCode: true,
            taxResolutionStatus: true,
          },
        },
        purchaseOrder: { select: { id: true, orderNumber: true } },
        tolerancePolicy: true,
        lines: { orderBy: { lineNumber: 'asc' } },
        receipts: {
          include: {
            goodsReceipt: {
              select: {
                id: true,
                receiptNumber: true,
                receivedAt: true,
                status: true,
              },
            },
          },
        },
        discrepancies: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!reconciliation) {
      throw new NotFoundException('Reconciliation not found.');
    }
    const references = {
      invoice: reconciliation.invoice,
      purchaseOrder: reconciliation.purchaseOrder,
    };
    return {
      reconciliationId: reconciliation.id,
      status: reconciliation.status,
      matchStatus: reconciliation.matchStatus,
      engineVersion: reconciliation.engineVersion,
      reconciledAt: reconciliation.reconciledAt,
      invoice: reconciliation.invoice,
      purchaseOrder: reconciliation.purchaseOrder,
      tolerancePolicy: reconciliation.tolerancePolicy
        ? {
            id: reconciliation.tolerancePolicy.id,
            name: reconciliation.tolerancePolicy.name,
            version: reconciliation.tolerancePolicy.version,
            pricePercent: reconciliation.tolerancePolicy.pricePercent.toString(),
            priceAbsolute: reconciliation.tolerancePolicy.priceAbsolute.toString(),
            quantityPercent:
              reconciliation.tolerancePolicy.quantityPercent.toString(),
            quantityAbsolute:
              reconciliation.tolerancePolicy.quantityAbsolute.toString(),
            taxAbsolute: reconciliation.tolerancePolicy.taxAbsolute.toString(),
            totalAbsolute: reconciliation.tolerancePolicy.totalAbsolute.toString(),
          }
        : null,
      goodsReceipts: reconciliation.receipts.map((link) => link.goodsReceipt),
      evidenceAvailable: reconciliation.lines.length > 0,
      lines: reconciliation.lines.map((line) => ({
        lineNumber: line.lineNumber,
        invoiceItemId: line.invoiceItemId,
        purchaseOrderItemId: line.purchaseOrderItemId,
        identificationMethod: line.identificationMethod,
        lineStatus: line.lineStatus,
        evidence: line.evidence,
      })),
      discrepancies: reconciliation.discrepancies.map((discrepancy) =>
        serializeDiscrepancy(discrepancy, references),
      ),
    };
  }
}
