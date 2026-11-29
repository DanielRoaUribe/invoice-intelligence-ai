import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { recordAudit } from '../common/audit.js';
import { lockPurchaseOrder } from '../common/locks.js';
import {
  type ExactDecimalValue,
  formatDecimal,
  toDecimal,
  zero,
} from '../common/money.js';
import { buildPagination } from '../common/pagination.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadBalances } from '../purchase-orders/balances/purchase-order-balance.js';
import { canReceive } from '../purchase-orders/domain/purchase-order-state.js';
import type { CreateGoodsReceiptDto } from './dto/create-goods-receipt.dto.js';
import type { GoodsReceiptListQueryDto } from './dto/goods-receipt-list-query.dto.js';
import { serializeGoodsReceipt } from './goods-receipt-response.js';

export interface GoodsReceiptRequest {
  actor: AuthenticatedUser;
  requestId: string | null;
}

interface NormalizedReceiptLine {
  purchaseOrderItemId: string;
  quantityReceived: ExactDecimalValue;
  quantityRejected: ExactDecimalValue;
  notes: string | null;
}

type ReceiptWithItems = Prisma.GoodsReceiptGetPayload<{
  include: { items: true };
}>;
type OrderWithItems = Prisma.PurchaseOrderGetPayload<{
  include: { items: true };
}>;

@Injectable()
export class GoodsReceiptsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a DRAFT receipt (or receives it at once). Re-sending the same
   * receipt number with identical lines returns the existing receipt; a
   * different content for the same number is a conflict.
   */
  async create(input: CreateGoodsReceiptDto, request: GoodsReceiptRequest) {
    const lines = this.normalizeLines(input);
    const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
    try {
      return await this.prisma.$transaction(async (transaction) => {
        await lockPurchaseOrder(transaction, input.purchaseOrderId);
        const order = await transaction.purchaseOrder.findUnique({
          where: { id: input.purchaseOrderId },
          include: { items: true },
        });
        if (!order) {
          throw new NotFoundException('Purchase order not found.');
        }
        this.assertReceivable(order);
        const orderItemIds = new Set(order.items.map((item) => item.id));
        for (const line of lines) {
          if (!orderItemIds.has(line.purchaseOrderItemId)) {
            throw new UnprocessableEntityException({
              code: 'LINE_NOT_IN_PURCHASE_ORDER',
              message: `Line ${line.purchaseOrderItemId} does not belong to this purchase order.`,
            });
          }
        }

        const existing = await transaction.goodsReceipt.findUnique({
          where: {
            purchaseOrderId_receiptNumber: {
              purchaseOrderId: order.id,
              receiptNumber: input.receiptNumber,
            },
          },
          include: { items: true },
        });
        let receipt: ReceiptWithItems;
        let replayed = false;
        if (existing) {
          if (!this.sameContent(existing, lines)) {
            throw new ConflictException({
              code: 'RECEIPT_NUMBER_EXISTS',
              message:
                'A receipt with this number already exists for the order with different content.',
            });
          }
          receipt = existing;
          replayed = true;
        } else {
          const itemById = new Map(order.items.map((item) => [item.id, item]));
          receipt = await transaction.goodsReceipt.create({
            data: {
              vendorId: order.vendorId,
              purchaseOrderId: order.id,
              receiptNumber: input.receiptNumber,
              receivedAt,
              status: 'DRAFT',
              sourceSystem: 'MANUAL',
              externalId: null,
              origin: 'APP_CREATED',
              receivedById: request.actor.id,
              notes: input.notes ?? null,
              items: {
                create: lines.map((line, index) => {
                  const orderItem = itemById.get(line.purchaseOrderItemId)!;
                  return {
                    purchaseOrderItemId: line.purchaseOrderItemId,
                    lineNumber: index + 1,
                    description: orderItem.description,
                    unitOfMeasure: orderItem.unitOfMeasure,
                    quantityReceived: line.quantityReceived.toFixed(4),
                    quantityRejected: line.quantityRejected.toFixed(4),
                    notes: line.notes,
                  };
                }),
              },
            },
            include: { items: true },
          });
          await recordAudit(transaction, {
            actorId: request.actor.id,
            requestId: request.requestId,
            action: 'GOODS_RECEIPT_CREATED',
            entityType: 'GoodsReceipt',
            entityId: receipt.id,
            afterState: {
              receiptNumber: receipt.receiptNumber,
              purchaseOrderId: order.id,
              status: 'DRAFT',
              lineCount: lines.length,
            },
            metadata: { origin: 'APP_CREATED', purchaseOrderOrigin: order.origin },
          });
        }

        if (input.receiveImmediately && receipt.status === 'DRAFT') {
          receipt = await this.applyReceive(
            transaction,
            receipt,
            order,
            request,
          );
        }
        return { receipt: serializeGoodsReceipt(receipt), replayed };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: 'RECEIPT_NUMBER_EXISTS',
          message: 'A receipt with this number already exists for the order.',
        });
      }
      throw error;
    }
  }

  /** DRAFT to RECEIVED. Calling it again on a received receipt is a no-op. */
  async receive(goodsReceiptId: string, request: GoodsReceiptRequest) {
    return this.prisma.$transaction(async (transaction) => {
      const { receipt, order } = await this.lockAndLoad(
        transaction,
        goodsReceiptId,
      );
      if (receipt.status === 'RECEIVED') {
        return serializeGoodsReceipt(receipt);
      }
      if (receipt.status !== 'DRAFT') {
        throw new ConflictException({
          code: 'RECEIPT_NOT_RECEIVABLE',
          message: `A ${receipt.status} receipt cannot be received.`,
        });
      }
      this.assertReceivable(order);
      return serializeGoodsReceipt(
        await this.applyReceive(transaction, receipt, order, request),
      );
    });
  }

  /** RECEIVED to REVERSED. ADMIN only (enforced by the controller). */
  async reverse(
    goodsReceiptId: string,
    reason: string,
    request: GoodsReceiptRequest,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const { receipt, order } = await this.lockAndLoad(
        transaction,
        goodsReceiptId,
      );
      if (receipt.origin !== 'APP_CREATED') {
        throw new ConflictException({
          code: 'RECEIPT_READ_ONLY_ETL',
          message: 'Receipts imported by the ETL cannot be reversed here.',
        });
      }
      if (receipt.status !== 'RECEIVED') {
        throw new ConflictException({
          code: 'RECEIPT_NOT_REVERSIBLE',
          message: `Only a RECEIVED receipt can be reversed (current: ${receipt.status}).`,
        });
      }
      const approved = await transaction.invoice.count({
        where: {
          purchaseOrderId: order.id,
          status: { in: ['APPROVED', 'PAID'] },
        },
      });
      if (approved > 0) {
        throw new ConflictException({
          code: 'RECEIPT_USED_BY_APPROVED_INVOICE',
          message:
            'The order has approved or paid invoices that depend on the received quantities.',
        });
      }
      const balances = await loadBalances(
        transaction,
        receipt.items.map((item) => item.purchaseOrderItemId),
      );
      for (const item of receipt.items) {
        const previous = balances.get(item.purchaseOrderItemId) ?? {
          received: zero(),
          rejected: zero(),
        };
        const received = previous.received.minus(item.quantityReceived.toString());
        const rejected = previous.rejected.minus(item.quantityRejected.toString());
        if (received.lt(0) || rejected.lt(0)) {
          throw new ConflictException({
            code: 'BALANCE_INCONSISTENT',
            message:
              'The stored balance is lower than the receipt. Rebuild the balances before reversing.',
          });
        }
        await this.writeBalance(
          transaction,
          item.purchaseOrderItemId,
          previous.received,
          received,
          rejected,
          balances.has(item.purchaseOrderItemId),
        );
      }
      const reversedAt = new Date();
      const updated = await transaction.goodsReceipt.update({
        where: { id: receipt.id },
        data: {
          status: 'REVERSED',
          reversedAt,
          reversalReason: reason.trim(),
        },
        include: { items: true },
      });
      await recordAudit(transaction, {
        actorId: request.actor.id,
        requestId: request.requestId,
        action: 'GOODS_RECEIPT_REVERSED',
        entityType: 'GoodsReceipt',
        entityId: receipt.id,
        beforeState: { status: 'RECEIVED' },
        afterState: { status: 'REVERSED', reversedAt: reversedAt.toISOString() },
        metadata: { origin: receipt.origin, reason: reason.trim() },
      });
      return serializeGoodsReceipt(updated);
    });
  }

  async list(query: GoodsReceiptListQueryDto) {
    const where: Prisma.GoodsReceiptWhereInput = {
      ...(query.purchaseOrderId ? { purchaseOrderId: query.purchaseOrderId } : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.goodsReceipt.findMany({
        where,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          items: true,
          purchaseOrder: { select: { id: true, orderNumber: true } },
        },
      }),
      this.prisma.goodsReceipt.count({ where }),
    ]);
    return {
      data: rows.map(serializeGoodsReceipt),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  async getById(goodsReceiptId: string) {
    const receipt = await this.prisma.goodsReceipt.findUnique({
      where: { id: goodsReceiptId },
      include: {
        items: true,
        purchaseOrder: { select: { id: true, orderNumber: true } },
      },
    });
    if (!receipt) {
      throw new NotFoundException('Goods receipt not found.');
    }
    return serializeGoodsReceipt(receipt);
  }

  /**
   * Validates every line against the ordered quantity first, then writes the
   * new balances. The order lock is already held by the caller, and each write
   * is conditional on the previous value as a second barrier.
   */
  private async applyReceive(
    transaction: Prisma.TransactionClient,
    receipt: ReceiptWithItems,
    order: OrderWithItems,
    request: GoodsReceiptRequest,
  ): Promise<ReceiptWithItems> {
    const orderItems = new Map(order.items.map((item) => [item.id, item]));
    const balances = await loadBalances(
      transaction,
      receipt.items.map((item) => item.purchaseOrderItemId),
    );
    const planned = receipt.items.map((item) => {
      const orderItem = orderItems.get(item.purchaseOrderItemId);
      if (!orderItem) {
        throw new UnprocessableEntityException({
          code: 'LINE_NOT_IN_PURCHASE_ORDER',
          message: `Line ${item.purchaseOrderItemId} does not belong to this purchase order.`,
        });
      }
      const previous = balances.get(item.purchaseOrderItemId) ?? {
        received: zero(),
        rejected: zero(),
      };
      const received = previous.received.plus(item.quantityReceived.toString());
      const ordered = toDecimal(orderItem.quantity);
      if (received.gt(ordered)) {
        throw new ConflictException({
          code: 'OVER_RECEIPT_NOT_ALLOWED',
          message: `Line ${orderItem.lineNumber} would exceed the ordered quantity.`,
          details: {
            purchaseOrderItemId: orderItem.id,
            ordered: formatDecimal(ordered),
            alreadyReceived: formatDecimal(previous.received),
            attempted: formatDecimal(item.quantityReceived),
          },
        });
      }
      return {
        itemId: item.purchaseOrderItemId,
        exists: balances.has(item.purchaseOrderItemId),
        previousReceived: previous.received,
        received,
        rejected: previous.rejected.plus(item.quantityRejected.toString()),
      };
    });
    for (const line of planned) {
      await this.writeBalance(
        transaction,
        line.itemId,
        line.previousReceived,
        line.received,
        line.rejected,
        line.exists,
      );
    }
    const claimed = await transaction.goodsReceipt.updateMany({
      where: { id: receipt.id, status: 'DRAFT' },
      data: { status: 'RECEIVED' },
    });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'RECEIPT_NOT_RECEIVABLE',
        message: 'The receipt is no longer a draft.',
      });
    }
    await recordAudit(transaction, {
      actorId: request.actor.id,
      requestId: request.requestId,
      action: 'GOODS_RECEIPT_RECEIVED',
      entityType: 'GoodsReceipt',
      entityId: receipt.id,
      beforeState: { status: 'DRAFT' },
      afterState: {
        status: 'RECEIVED',
        lines: receipt.items.map((item) => ({
          purchaseOrderItemId: item.purchaseOrderItemId,
          quantityReceived: formatDecimal(item.quantityReceived),
          quantityRejected: formatDecimal(item.quantityRejected),
        })),
      },
      metadata: { origin: receipt.origin, purchaseOrderOrigin: order.origin },
    });
    return { ...receipt, status: 'RECEIVED' };
  }

  private async writeBalance(
    transaction: Prisma.TransactionClient,
    purchaseOrderItemId: string,
    previousReceived: ExactDecimalValue,
    received: ExactDecimalValue,
    rejected: ExactDecimalValue,
    exists: boolean,
  ): Promise<void> {
    if (!exists) {
      await transaction.purchaseOrderItemBalance.create({
        data: {
          purchaseOrderItemId,
          quantityReceived: received.toFixed(4),
          quantityRejected: rejected.toFixed(4),
        },
      });
      return;
    }
    const written = await transaction.purchaseOrderItemBalance.updateMany({
      where: {
        purchaseOrderItemId,
        quantityReceived: previousReceived.toFixed(4),
      },
      data: {
        quantityReceived: received.toFixed(4),
        quantityRejected: rejected.toFixed(4),
      },
    });
    if (written.count !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_RECEIPT',
        message: 'The received quantity changed concurrently. Retry.',
      });
    }
  }

  private async lockAndLoad(
    transaction: Prisma.TransactionClient,
    goodsReceiptId: string,
  ): Promise<{ receipt: ReceiptWithItems; order: OrderWithItems }> {
    const head = await transaction.goodsReceipt.findUnique({
      where: { id: goodsReceiptId },
      select: { purchaseOrderId: true },
    });
    if (!head) {
      throw new NotFoundException('Goods receipt not found.');
    }
    await lockPurchaseOrder(transaction, head.purchaseOrderId);
    const receipt = await transaction.goodsReceipt.findUnique({
      where: { id: goodsReceiptId },
      include: { items: true },
    });
    const order = await transaction.purchaseOrder.findUnique({
      where: { id: head.purchaseOrderId },
      include: { items: true },
    });
    if (!receipt || !order) {
      throw new NotFoundException('Goods receipt not found.');
    }
    return { receipt, order };
  }

  private assertReceivable(order: { status: string }): void {
    if (!canReceive(order.status as Parameters<typeof canReceive>[0])) {
      throw new ConflictException({
        code: 'PURCHASE_ORDER_NOT_RECEIVABLE',
        message: `A ${order.status} purchase order cannot receive goods.`,
      });
    }
  }

  private normalizeLines(input: CreateGoodsReceiptDto): NormalizedReceiptLine[] {
    const seen = new Set<string>();
    return input.lines.map((line) => {
      if (seen.has(line.purchaseOrderItemId)) {
        throw new BadRequestException(
          `Line ${line.purchaseOrderItemId} appears more than once.`,
        );
      }
      seen.add(line.purchaseOrderItemId);
      const quantityReceived = toDecimal(line.quantityReceived);
      const quantityRejected = toDecimal(line.quantityRejected ?? '0');
      if (quantityReceived.isZero() && quantityRejected.isZero()) {
        throw new BadRequestException(
          'Each line needs a received or a rejected quantity greater than zero.',
        );
      }
      const notes = line.notes?.trim() || null;
      if (quantityRejected.gt(0) && !notes) {
        throw new BadRequestException(
          'Notes are required when a quantity is rejected.',
        );
      }
      return {
        purchaseOrderItemId: line.purchaseOrderItemId,
        quantityReceived,
        quantityRejected,
        notes,
      };
    });
  }

  private sameContent(
    existing: ReceiptWithItems,
    lines: NormalizedReceiptLine[],
  ): boolean {
    if (existing.items.length !== lines.length) {
      return false;
    }
    const byItem = new Map(
      existing.items.map((item) => [item.purchaseOrderItemId, item]),
    );
    return lines.every((line) => {
      const stored = byItem.get(line.purchaseOrderItemId);
      return (
        stored !== undefined &&
        toDecimal(stored.quantityReceived).eq(line.quantityReceived) &&
        toDecimal(stored.quantityRejected).eq(line.quantityRejected)
      );
    });
  }
}
