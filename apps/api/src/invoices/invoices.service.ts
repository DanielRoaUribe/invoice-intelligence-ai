import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { recordAudit } from '../common/audit.js';
import { lockPurchaseOrders } from '../common/locks.js';
import { buildPagination } from '../common/pagination.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { canInvoice } from '../purchase-orders/domain/purchase-order-state.js';
import type { InvoiceListQueryDto } from './dto/invoice-list-query.dto.js';
import type { LinkInvoicePurchaseOrderDto } from './dto/link-purchase-order.dto.js';
import { serializeInvoice } from './invoice-response.js';

export interface InvoiceRequest {
  actor: AuthenticatedUser;
  requestId: string | null;
}

const detailInclude = {
  vendor: { select: { id: true, name: true } },
  purchaseOrder: { select: { id: true, orderNumber: true } },
  items: { orderBy: { lineNumber: 'asc' as const } },
  reconciliations: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: { id: true, status: true, matchStatus: true, reconciledAt: true },
  },
} satisfies Prisma.InvoiceInclude;

/**
 * Validates that an invoice may be associated with an order and returns the
 * reason it cannot. Shared with the document confirmation flow so both paths
 * apply identical rules.
 */
export function assertInvoiceMatchesOrder(
  invoice: { vendorId: string; currencyCode: string },
  order: { vendorId: string; currencyCode: string; status: string },
): void {
  if (invoice.vendorId !== order.vendorId) {
    throw new UnprocessableEntityException({
      code: 'VENDOR_MISMATCH',
      message: 'The invoice and the purchase order belong to different vendors.',
    });
  }
  if (
    invoice.currencyCode.trim().toUpperCase() !==
    order.currencyCode.trim().toUpperCase()
  ) {
    throw new UnprocessableEntityException({
      code: 'CURRENCY_MISMATCH',
      message: 'The invoice and the purchase order use different currencies.',
    });
  }
  if (!canInvoice(order.status as Parameters<typeof canInvoice>[0])) {
    throw new ConflictException({
      code: 'PURCHASE_ORDER_NOT_INVOICEABLE',
      message: `A ${order.status} purchase order cannot be invoiced.`,
    });
  }
}

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: InvoiceListQueryDto) {
    const where: Prisma.InvoiceWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.purchaseOrderId
        ? { purchaseOrderId: query.purchaseOrderId }
        : query.hasPurchaseOrder === true
          ? { purchaseOrderId: { not: null } }
          : query.hasPurchaseOrder === false
            ? { purchaseOrderId: null }
            : {}),
    };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.invoice.findMany({
        where,
        orderBy: [{ invoiceDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          vendor: { select: { id: true, name: true } },
          purchaseOrder: { select: { id: true, orderNumber: true } },
          reconciliations: detailInclude.reconciliations,
        },
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return {
      data: rows.map(serializeInvoice),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  async getById(invoiceId: string) {
    return this.loadDetail(this.prisma, invoiceId);
  }

  /**
   * Associates an invoice with a purchase order and, optionally, its lines.
   * Runs under the lock of every order involved so reconciliation and receipts
   * never observe a half-applied association.
   */
  async linkPurchaseOrder(
    invoiceId: string,
    input: LinkInvoicePurchaseOrderDto,
    { actor, requestId }: InvoiceRequest,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const head = await transaction.invoice.findUnique({
        where: { id: invoiceId },
        select: { purchaseOrderId: true },
      });
      if (!head) {
        throw new NotFoundException('Invoice not found.');
      }
      await lockPurchaseOrders(
        transaction,
        [head.purchaseOrderId, input.purchaseOrderId].filter(
          (id): id is string => id !== null,
        ),
      );
      const invoice = await transaction.invoice.findUnique({
        where: { id: invoiceId },
        include: { items: true },
      });
      const order = await transaction.purchaseOrder.findUnique({
        where: { id: input.purchaseOrderId },
        include: { items: { select: { id: true } } },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found.');
      }
      if (!order) {
        throw new NotFoundException('Purchase order not found.');
      }
      if (invoice.status !== 'RECEIVED' && invoice.status !== 'UNDER_REVIEW') {
        throw new ConflictException({
          code: 'INVOICE_NOT_LINKABLE',
          message: `A ${invoice.status} invoice can no longer change its purchase order.`,
        });
      }
      assertInvoiceMatchesOrder(invoice, order);

      const invoiceItemIds = new Set(invoice.items.map((item) => item.id));
      const orderItemIds = new Set(order.items.map((item) => item.id));
      const links = new Map<string, string | null>();
      for (const link of input.lineLinks ?? []) {
        if (links.has(link.invoiceItemId)) {
          throw new BadRequestException(
            `Invoice line ${link.invoiceItemId} appears more than once.`,
          );
        }
        if (!invoiceItemIds.has(link.invoiceItemId)) {
          throw new UnprocessableEntityException({
            code: 'INVOICE_LINE_NOT_FOUND',
            message: `Invoice line ${link.invoiceItemId} does not belong to this invoice.`,
          });
        }
        if (
          link.purchaseOrderItemId !== null &&
          !orderItemIds.has(link.purchaseOrderItemId)
        ) {
          throw new UnprocessableEntityException({
            code: 'LINE_NOT_IN_PURCHASE_ORDER',
            message: `Line ${link.purchaseOrderItemId} does not belong to the purchase order.`,
          });
        }
        links.set(link.invoiceItemId, link.purchaseOrderItemId);
      }

      const orderChanged = invoice.purchaseOrderId !== order.id;
      for (const item of invoice.items) {
        const target = links.has(item.id)
          ? links.get(item.id)!
          : orderChanged
            ? null
            : item.purchaseOrderItemId;
        if (target !== item.purchaseOrderItemId) {
          await transaction.invoiceItem.update({
            where: { id: item.id },
            data: { purchaseOrderItemId: target },
          });
        }
      }
      await transaction.invoice.update({
        where: { id: invoice.id },
        data: { purchaseOrderId: order.id },
      });
      await recordAudit(transaction, {
        actorId: actor.id,
        requestId,
        action: 'INVOICE_PURCHASE_ORDER_LINKED',
        entityType: 'Invoice',
        entityId: invoice.id,
        beforeState: { purchaseOrderId: invoice.purchaseOrderId },
        afterState: {
          purchaseOrderId: order.id,
          lineLinks: Object.fromEntries(links),
        },
        metadata: { purchaseOrderOrigin: order.origin },
      });
      return this.loadDetail(transaction, invoice.id);
    });
  }

  private async loadDetail(
    client: Prisma.TransactionClient,
    invoiceId: string,
  ) {
    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      include: detailInclude,
    });
    if (!invoice) {
      throw new NotFoundException('Invoice not found.');
    }
    return serializeInvoice(invoice);
  }
}
