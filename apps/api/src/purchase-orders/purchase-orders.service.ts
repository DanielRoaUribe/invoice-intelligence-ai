import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { recordAudit } from '../common/audit.js';
import { parseDateOnly } from '../common/dates.js';
import { lockPurchaseOrder } from '../common/locks.js';
import {
  type ExactDecimalValue,
  formatDecimal,
  toDecimal,
  zero,
} from '../common/money.js';
import { buildPagination } from '../common/pagination.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { assertVersion } from '../common/request-context.js';
import { serializeGoodsReceipt } from '../goods-receipts/goods-receipt-response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { serializeInvoice } from '../invoices/invoice-response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaginationQueryDto } from '../reconciliation/dto/pagination-query.dto.js';
import { receiptProgress } from './balances/purchase-order-balance.js';
import type { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto.js';
import type { PurchaseOrderLineDto } from './dto/purchase-order-line.dto.js';
import type { PurchaseOrderListQueryDto } from './dto/purchase-order-list-query.dto.js';
import type { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto.js';
import {
  type PurchaseOrderLineAmounts,
  calculateLineAmounts,
  calculateTotals,
} from './domain/purchase-order-totals.js';
import {
  type OrderOrigin,
  type OrderStatus,
  allowedActions,
  assertAppOwned,
} from './domain/purchase-order-state.js';

export interface PurchaseOrderRequest {
  actor: AuthenticatedUser;
  requestId: string | null;
  /** Value of the If-Match header, when the client sent one. */
  expectedVersion?: number;
}

interface NormalizedLine {
  lineNumber: number;
  productCode: string | null;
  description: string;
  quantity: ExactDecimalValue;
  unitOfMeasure: string;
  unitPrice: ExactDecimalValue;
  taxRate: ExactDecimalValue;
  amounts: PurchaseOrderLineAmounts;
}

const orderInclude = {
  vendor: { select: { id: true, name: true, taxIdentifier: true } },
  items: { orderBy: { lineNumber: 'asc' as const }, include: { balance: true } },
} satisfies Prisma.PurchaseOrderInclude;

type OrderWithItems = Prisma.PurchaseOrderGetPayload<{
  include: typeof orderInclude;
}>;

function normalizeLines(lines: PurchaseOrderLineDto[]): NormalizedLine[] {
  const numbers = new Set<number>();
  const codes = new Set<string>();
  return lines.map((line) => {
    if (numbers.has(line.lineNumber)) {
      throw new BadRequestException(
        `Line number ${line.lineNumber} is repeated.`,
      );
    }
    numbers.add(line.lineNumber);
    const productCode = line.productCode?.trim().toUpperCase() || null;
    if (productCode) {
      if (codes.has(productCode)) {
        throw new BadRequestException(
          `Product code ${productCode} is repeated in the order.`,
        );
      }
      codes.add(productCode);
    }
    const description = line.description.trim();
    if (!description) {
      throw new BadRequestException('Line descriptions are required.');
    }
    const quantity = toDecimal(line.quantity, 'quantity');
    if (!quantity.gt(0)) {
      throw new BadRequestException(
        `Line ${line.lineNumber} quantity must be greater than zero.`,
      );
    }
    const unitPrice = toDecimal(line.unitPrice, 'unitPrice');
    const taxRate = toDecimal(line.taxRate ?? '0', 'taxRate');
    return {
      lineNumber: line.lineNumber,
      productCode,
      description,
      quantity,
      unitOfMeasure: (line.unitOfMeasure ?? 'EA').toUpperCase(),
      unitPrice,
      taxRate,
      amounts: calculateLineAmounts({
        quantity: quantity.toString(),
        unitPrice: unitPrice.toString(),
        taxRate: taxRate.toString(),
      }),
    };
  });
}

function itemCreateData(line: NormalizedLine) {
  return {
    lineNumber: line.lineNumber,
    productCode: line.productCode,
    description: line.description,
    quantity: line.quantity.toFixed(4),
    unitOfMeasure: line.unitOfMeasure,
    unitPrice: line.unitPrice.toFixed(4),
    taxRate: line.taxRate.toFixed(6),
    lineSubtotal: line.amounts.lineSubtotal.toFixed(4),
    taxAmount: line.amounts.taxAmount.toFixed(4),
    lineTotal: line.amounts.lineTotal.toFixed(4),
  };
}

function totalsData(lines: NormalizedLine[]) {
  const totals = calculateTotals(lines.map((line) => line.amounts));
  return {
    subtotal: totals.subtotal.toFixed(4),
    taxAmount: totals.taxAmount.toFixed(4),
    totalAmount: totals.totalAmount.toFixed(4),
  };
}

function summarize(order: {
  id: string;
  orderNumber: string;
  status: string;
  origin: string;
  currencyCode: string;
  orderedAt: Date;
  expectedAt: Date | null;
  subtotal: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  version: number;
  createdAt: Date;
  vendor?: { id: string; name: string };
}) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    vendor: order.vendor,
    status: order.status,
    origin: order.origin,
    currencyCode: order.currencyCode.trim(),
    orderedAt: order.orderedAt,
    expectedAt: order.expectedAt,
    subtotal: formatDecimal(order.subtotal),
    taxAmount: formatDecimal(order.taxAmount),
    totalAmount: formatDecimal(order.totalAmount),
    version: order.version,
    createdAt: order.createdAt,
  };
}

function serializeDetail(
  order: OrderWithItems,
  invoicedByItem: Map<string, ExactDecimalValue>,
) {
  let allZero = true;
  let allComplete = order.items.length > 0;
  let anyOver = false;
  const lines = order.items.map((item) => {
    const ordered = toDecimal(item.quantity);
    const received = toDecimal(item.balance?.quantityReceived ?? '0');
    const rejected = toDecimal(item.balance?.quantityRejected ?? '0');
    const progress = receiptProgress(ordered, received);
    if (received.gt(0)) allZero = false;
    if (received.lt(ordered)) allComplete = false;
    if (progress === 'OVER_RECEIVED') anyOver = true;
    const pending = ordered.minus(received);
    return {
      id: item.id,
      lineNumber: item.lineNumber,
      productCode: item.productCode,
      description: item.description,
      unitOfMeasure: item.unitOfMeasure,
      quantity: formatDecimal(ordered),
      unitPrice: formatDecimal(item.unitPrice),
      taxRate: item.taxRate === null ? null : item.taxRate.toFixed(6),
      lineSubtotal: formatDecimal(item.lineSubtotal),
      taxAmount: formatDecimal(item.taxAmount),
      lineTotal: formatDecimal(item.lineTotal),
      quantityReceived: formatDecimal(received),
      quantityRejected: formatDecimal(rejected),
      quantityInvoiced: formatDecimal(invoicedByItem.get(item.id) ?? zero()),
      quantityPending: formatDecimal(pending.gt(0) ? pending : zero()),
      receiptProgress: progress,
    };
  });
  const orderProgress = allZero
    ? 'NOT_RECEIVED'
    : allComplete
      ? 'FULLY_RECEIVED'
      : 'PARTIALLY_RECEIVED';
  return {
    ...summarize(order),
    vendor: order.vendor,
    notes: order.notes,
    createdById: order.createdById,
    issuedAt: order.issuedAt,
    cancelledAt: order.cancelledAt,
    cancellationReason: order.cancellationReason,
    closedAt: order.closedAt,
    closeReason: order.closeReason,
    receiptProgress: orderProgress,
    hasOverReceipt: anyOver,
    allowedActions: allowedActions({
      origin: order.origin as OrderOrigin,
      status: order.status as OrderStatus,
    }),
    lines,
  };
}

@Injectable()
export class PurchaseOrdersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreatePurchaseOrderDto, request: PurchaseOrderRequest) {
    const lines = normalizeLines(input.lines);
    const orderedAt = input.orderedAt
      ? parseDateOnly(input.orderedAt, 'orderedAt')
      : new Date();
    const expectedAt = input.expectedAt
      ? parseDateOnly(input.expectedAt, 'expectedAt')
      : null;
    if (expectedAt && expectedAt.getTime() < startOfUtcDay(orderedAt)) {
      throw new BadRequestException('expectedAt cannot precede orderedAt.');
    }
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const vendor = await transaction.vendor.findUnique({
          where: { id: input.vendorId },
          select: { id: true },
        });
        if (!vendor) {
          throw new UnprocessableEntityException({
            code: 'VENDOR_NOT_FOUND',
            message: 'The vendor does not exist.',
          });
        }
        const duplicate = await transaction.purchaseOrder.findUnique({
          where: {
            vendorId_orderNumber: {
              vendorId: vendor.id,
              orderNumber: input.orderNumber,
            },
          },
          select: { id: true },
        });
        if (duplicate) {
          throw this.duplicateNumber();
        }
        const created = await transaction.purchaseOrder.create({
          data: {
            vendorId: vendor.id,
            orderNumber: input.orderNumber,
            orderedAt,
            expectedAt,
            status: 'DRAFT',
            currencyCode: input.currencyCode,
            sourceSystem: 'MANUAL',
            externalId: null,
            origin: 'APP_CREATED',
            createdById: request.actor.id,
            notes: input.notes ?? null,
            ...totalsData(lines),
            items: { create: lines.map(itemCreateData) },
          },
          select: { id: true },
        });
        await recordAudit(transaction, {
          actorId: request.actor.id,
          requestId: request.requestId,
          action: 'PURCHASE_ORDER_CREATED',
          entityType: 'PurchaseOrder',
          entityId: created.id,
          afterState: {
            orderNumber: input.orderNumber,
            vendorId: vendor.id,
            status: 'DRAFT',
            ...totalsData(lines),
            lineCount: lines.length,
          },
          metadata: { origin: 'APP_CREATED' },
        });
        return this.loadDetail(transaction, created.id);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw this.duplicateNumber();
      }
      throw error;
    }
  }

  async list(query: PurchaseOrderListQueryDto) {
    const orderedAt: Prisma.DateTimeFilter = {};
    if (query.orderedFrom) {
      orderedAt.gte = parseDateOnly(query.orderedFrom, 'orderedFrom');
    }
    if (query.orderedTo) {
      const end = parseDateOnly(query.orderedTo, 'orderedTo');
      orderedAt.lt = new Date(end.getTime() + 86_400_000);
    }
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.origin ? { origin: query.origin } : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.currencyCode ? { currencyCode: query.currencyCode } : {}),
      ...(query.orderNumber
        ? { orderNumber: { startsWith: query.orderNumber } }
        : {}),
      ...(Object.keys(orderedAt).length > 0 ? { orderedAt } : {}),
    };
    const orderBy: Prisma.PurchaseOrderOrderByWithRelationInput[] =
      query.sort === 'orderedAt:asc'
        ? [{ orderedAt: 'asc' }, { id: 'asc' }]
        : query.sort === 'totalAmount:desc'
          ? [{ totalAmount: 'desc' }, { id: 'asc' }]
          : query.sort === 'expectedAt:asc'
            ? [{ expectedAt: 'asc' }, { id: 'asc' }]
            : [{ orderedAt: 'desc' }, { id: 'desc' }];
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { vendor: { select: { id: true, name: true } } },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return {
      data: rows.map(summarize),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  async getById(purchaseOrderId: string) {
    return this.loadDetail(this.prisma, purchaseOrderId);
  }

  async update(
    purchaseOrderId: string,
    input: UpdatePurchaseOrderDto,
    request: PurchaseOrderRequest,
  ) {
    const fields = Object.keys(input) as Array<keyof UpdatePurchaseOrderDto>;
    if (fields.length === 0) {
      throw new BadRequestException('At least one field must be provided.');
    }
    try {
      return await this.mutate(
        purchaseOrderId,
        request,
        'PURCHASE_ORDER_UPDATED',
        async (transaction, order) => {
          assertAppOwned(order);
          if (order.status === 'OPEN') {
            const blocked = fields.filter(
              (field) => field !== 'expectedAt' && field !== 'notes',
            );
            if (blocked.length > 0) {
              throw this.notEditable(
                `Only expectedAt and notes can change while the order is OPEN (${blocked.join(', ')}).`,
              );
            }
          } else if (order.status !== 'DRAFT') {
            throw this.notEditable(
              `A ${order.status} purchase order cannot be edited.`,
            );
          }
          const orderedAt = input.orderedAt
            ? parseDateOnly(input.orderedAt, 'orderedAt')
            : undefined;
          const expectedAt =
            input.expectedAt === undefined
              ? undefined
              : input.expectedAt === null
                ? null
                : parseDateOnly(input.expectedAt, 'expectedAt');
          const effectiveOrdered = orderedAt ?? order.orderedAt;
          const effectiveExpected =
            expectedAt === undefined ? order.expectedAt : expectedAt;
          if (
            effectiveExpected &&
            effectiveExpected.getTime() < startOfUtcDay(effectiveOrdered)
          ) {
            throw new BadRequestException(
              'expectedAt cannot precede orderedAt.',
            );
          }
          return {
            ...(input.orderNumber !== undefined
              ? { orderNumber: input.orderNumber }
              : {}),
            ...(input.currencyCode !== undefined
              ? { currencyCode: input.currencyCode }
              : {}),
            ...(orderedAt ? { orderedAt } : {}),
            ...(expectedAt !== undefined ? { expectedAt } : {}),
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
          };
        },
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw this.duplicateNumber();
      }
      throw error;
    }
  }

  async replaceLines(
    purchaseOrderId: string,
    inputLines: PurchaseOrderLineDto[],
    request: PurchaseOrderRequest,
  ) {
    const lines = normalizeLines(inputLines);
    return this.mutate(
      purchaseOrderId,
      request,
      'PURCHASE_ORDER_LINES_REPLACED',
      async (transaction, order) => {
        assertAppOwned(order);
        if (order.status !== 'DRAFT') {
          throw this.notEditable('Lines can only be edited in DRAFT.');
        }
        await transaction.purchaseOrderItem.deleteMany({
          where: { purchaseOrderId: order.id },
        });
        await transaction.purchaseOrderItem.createMany({
          data: lines.map((line) => ({
            purchaseOrderId: order.id,
            ...itemCreateData(line),
          })),
        });
        return totalsData(lines);
      },
    );
  }

  async issue(purchaseOrderId: string, request: PurchaseOrderRequest) {
    return this.mutate(
      purchaseOrderId,
      request,
      'PURCHASE_ORDER_ISSUED',
      async (_transaction, order) => {
        assertAppOwned(order);
        if (order.status !== 'DRAFT') {
          throw this.invalidTransition(order.status, 'OPEN');
        }
        if (order.items.length === 0) {
          throw new UnprocessableEntityException({
            code: 'PURCHASE_ORDER_WITHOUT_LINES',
            message: 'An order needs at least one line to be issued.',
          });
        }
        return { status: 'OPEN' as const, issuedAt: new Date() };
      },
    );
  }

  async cancel(
    purchaseOrderId: string,
    reason: string,
    request: PurchaseOrderRequest,
  ) {
    return this.mutate(
      purchaseOrderId,
      request,
      'PURCHASE_ORDER_CANCELLED',
      async (transaction, order) => {
        assertAppOwned(order);
        if (order.status !== 'DRAFT' && order.status !== 'OPEN') {
          throw this.invalidTransition(order.status, 'CANCELLED');
        }
        const receipts = await transaction.goodsReceipt.count({
          where: { purchaseOrderId: order.id },
        });
        const invoices = await transaction.invoice.count({
          where: { purchaseOrderId: order.id },
        });
        if (receipts > 0) {
          throw new ConflictException({
            code: 'PURCHASE_ORDER_HAS_RECEIPTS',
            message: 'An order with goods receipts cannot be cancelled.',
          });
        }
        if (invoices > 0) {
          throw new ConflictException({
            code: 'PURCHASE_ORDER_HAS_INVOICES',
            message: 'An order with associated invoices cannot be cancelled.',
          });
        }
        return {
          status: 'CANCELLED' as const,
          cancelledAt: new Date(),
          cancellationReason: reason.trim(),
        };
      },
      { reason: reason.trim() },
    );
  }

  async close(
    purchaseOrderId: string,
    reason: string,
    request: PurchaseOrderRequest,
  ) {
    return this.mutate(
      purchaseOrderId,
      request,
      'PURCHASE_ORDER_CLOSED',
      async (_transaction, order) => {
        assertAppOwned(order);
        if (order.status !== 'OPEN' && order.status !== 'PARTIALLY_RECEIVED') {
          throw this.invalidTransition(order.status, 'CLOSED');
        }
        if (request.actor.role !== 'ADMIN') {
          const fullyReceived = order.items.every((item) =>
            toDecimal(item.balance?.quantityReceived ?? '0').gte(
              toDecimal(item.quantity),
            ),
          );
          if (!fullyReceived) {
            throw new ForbiddenException({
              code: 'CLOSE_REQUIRES_ADMIN',
              message:
                'Only an administrator can close an order that is not fully received.',
            });
          }
        }
        return {
          status: 'CLOSED' as const,
          closedAt: new Date(),
          closeReason: reason.trim(),
        };
      },
      { reason: reason.trim() },
    );
  }

  async listReceipts(purchaseOrderId: string, query: PaginationQueryDto) {
    await this.assertExists(purchaseOrderId);
    const where = { purchaseOrderId };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.goodsReceipt.findMany({
        where,
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { items: true },
      }),
      this.prisma.goodsReceipt.count({ where }),
    ]);
    return {
      data: rows.map(serializeGoodsReceipt),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  async listInvoices(purchaseOrderId: string, query: PaginationQueryDto) {
    await this.assertExists(purchaseOrderId);
    const where = { purchaseOrderId };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        where,
        orderBy: [{ invoiceDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          vendor: { select: { id: true, name: true } },
          reconciliations: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              matchStatus: true,
              reconciledAt: true,
            },
          },
        },
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return {
      data: rows.map(serializeInvoice),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  /**
   * Runs one state-changing operation under the order lock: lock, read,
   * optimistic version check, domain rules (via `decide`), versioned write,
   * audit entry, and returns the fresh detail.
   */
  private async mutate(
    purchaseOrderId: string,
    request: PurchaseOrderRequest,
    action: string,
    decide: (
      transaction: Prisma.TransactionClient,
      order: OrderWithItems,
    ) => Promise<Prisma.PurchaseOrderUpdateManyMutationInput>,
    metadata: Record<string, unknown> = {},
  ) {
    return this.prisma.$transaction(async (transaction) => {
      await lockPurchaseOrder(transaction, purchaseOrderId);
      const order = await transaction.purchaseOrder.findUnique({
        where: { id: purchaseOrderId },
        include: orderInclude,
      });
      if (!order) {
        throw new NotFoundException('Purchase order not found.');
      }
      assertVersion(request.expectedVersion, order.version);
      const data = await decide(transaction, order);
      const updated = await transaction.purchaseOrder.updateMany({
        where: { id: order.id, version: order.version },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'The resource was modified by someone else. Reload and retry.',
        });
      }
      const detail = await this.loadDetail(transaction, order.id);
      await recordAudit(transaction, {
        actorId: request.actor.id,
        requestId: request.requestId,
        action,
        entityType: 'PurchaseOrder',
        entityId: order.id,
        beforeState: {
          status: order.status,
          version: order.version,
          subtotal: formatDecimal(order.subtotal),
          totalAmount: formatDecimal(order.totalAmount),
        },
        afterState: {
          status: detail.status,
          version: detail.version,
          subtotal: detail.subtotal,
          totalAmount: detail.totalAmount,
        },
        metadata: { origin: order.origin, ...metadata },
      });
      return detail;
    });
  }

  private async loadDetail(
    client: Prisma.TransactionClient,
    purchaseOrderId: string,
  ) {
    const order = await client.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      include: orderInclude,
    });
    if (!order) {
      throw new NotFoundException('Purchase order not found.');
    }
    const invoiced = await client.invoiceItem.groupBy({
      by: ['purchaseOrderItemId'],
      where: {
        purchaseOrderItem: { purchaseOrderId },
        invoice: { status: { not: 'REJECTED' } },
      },
      _sum: { quantity: true },
    });
    const invoicedByItem = new Map<string, ExactDecimalValue>();
    for (const row of invoiced) {
      if (row.purchaseOrderItemId && row._sum.quantity) {
        invoicedByItem.set(row.purchaseOrderItemId, toDecimal(row._sum.quantity));
      }
    }
    return serializeDetail(order, invoicedByItem);
  }

  private async assertExists(purchaseOrderId: string): Promise<void> {
    const found = await this.prisma.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException('Purchase order not found.');
    }
  }

  private duplicateNumber(): ConflictException {
    return new ConflictException({
      code: 'PURCHASE_ORDER_NUMBER_EXISTS',
      message: 'This vendor already has a purchase order with that number.',
    });
  }

  private notEditable(message: string): ConflictException {
    return new ConflictException({
      code: 'PURCHASE_ORDER_NOT_EDITABLE',
      message,
    });
  }

  private invalidTransition(from: string, to: string): ConflictException {
    return new ConflictException({
      code: 'PURCHASE_ORDER_INVALID_TRANSITION',
      message: `A purchase order cannot move from ${from} to ${to}.`,
    });
  }
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
}
