import type { Prisma } from '../generated/prisma/client.js';
import { formatDecimal } from '../common/money.js';

interface ReceiptItemRow {
  id: string;
  lineNumber: number;
  purchaseOrderItemId: string;
  description: string;
  quantityReceived: Prisma.Decimal;
  quantityRejected: Prisma.Decimal;
  unitOfMeasure: string;
  notes: string | null;
}

interface ReceiptRow {
  id: string;
  receiptNumber: string;
  status: string;
  origin: string;
  purchaseOrderId: string;
  vendorId: string;
  receivedAt: Date;
  receivedById: string | null;
  notes: string | null;
  reversedAt: Date | null;
  reversalReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  items?: ReceiptItemRow[];
  purchaseOrder?: { id: string; orderNumber: string } | null;
}

/** Quantities are always four-decimal strings, never JSON numbers. */
export function serializeGoodsReceipt(receipt: ReceiptRow) {
  return {
    id: receipt.id,
    receiptNumber: receipt.receiptNumber,
    status: receipt.status,
    origin: receipt.origin,
    purchaseOrderId: receipt.purchaseOrderId,
    purchaseOrder: receipt.purchaseOrder
      ? {
          id: receipt.purchaseOrder.id,
          orderNumber: receipt.purchaseOrder.orderNumber,
        }
      : undefined,
    vendorId: receipt.vendorId,
    receivedAt: receipt.receivedAt,
    receivedById: receipt.receivedById,
    notes: receipt.notes,
    reversedAt: receipt.reversedAt,
    reversalReason: receipt.reversalReason,
    createdAt: receipt.createdAt,
    updatedAt: receipt.updatedAt,
    items: receipt.items
      ?.slice()
      .sort((left, right) => left.lineNumber - right.lineNumber)
      .map((item) => ({
        id: item.id,
        lineNumber: item.lineNumber,
        purchaseOrderItemId: item.purchaseOrderItemId,
        description: item.description,
        quantityReceived: formatDecimal(item.quantityReceived),
        quantityRejected: formatDecimal(item.quantityRejected),
        unitOfMeasure: item.unitOfMeasure,
        notes: item.notes,
      })),
  };
}
