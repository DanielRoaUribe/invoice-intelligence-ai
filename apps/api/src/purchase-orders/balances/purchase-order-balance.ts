import type { Prisma } from '../../generated/prisma/client.js';
import {
  type ExactDecimalValue,
  toDecimal,
  zero,
} from '../../common/money.js';

export type ReceiptProgress =
  | 'NOT_RECEIVED'
  | 'PARTIALLY_RECEIVED'
  | 'FULLY_RECEIVED'
  | 'OVER_RECEIVED';

export function receiptProgress(
  ordered: ExactDecimalValue,
  received: ExactDecimalValue,
): ReceiptProgress {
  if (received.lte(0)) return 'NOT_RECEIVED';
  if (received.lt(ordered)) return 'PARTIALLY_RECEIVED';
  if (received.eq(ordered)) return 'FULLY_RECEIVED';
  return 'OVER_RECEIVED';
}

export interface LineBalance {
  received: ExactDecimalValue;
  rejected: ExactDecimalValue;
}

export async function loadBalances(
  client: Prisma.TransactionClient,
  purchaseOrderItemIds: string[],
): Promise<Map<string, LineBalance>> {
  const rows = await client.purchaseOrderItemBalance.findMany({
    where: { purchaseOrderItemId: { in: purchaseOrderItemIds } },
  });
  return new Map(
    rows.map((row) => [
      row.purchaseOrderItemId,
      {
        received: toDecimal(row.quantityReceived),
        rejected: toDecimal(row.quantityRejected),
      },
    ]),
  );
}

/**
 * Recomputes the balances of the given orders from RECEIVED goods receipts.
 * GoodsReceiptItem is the source of truth, so this is idempotent and safe to
 * call after any bulk load (the ETL does) or as a repair step.
 */
export async function rebuildPurchaseOrderBalances(
  transaction: Prisma.TransactionClient,
  purchaseOrderIds: string[],
): Promise<void> {
  if (purchaseOrderIds.length === 0) {
    return;
  }
  const items = await transaction.purchaseOrderItem.findMany({
    where: { purchaseOrderId: { in: purchaseOrderIds } },
    select: { id: true },
  });
  const sums = await transaction.goodsReceiptItem.groupBy({
    by: ['purchaseOrderItemId'],
    where: {
      goodsReceipt: { status: 'RECEIVED' },
      purchaseOrderItem: { purchaseOrderId: { in: purchaseOrderIds } },
    },
    _sum: { quantityReceived: true, quantityRejected: true },
  });
  const byItem = new Map(
    sums.map((row) => [row.purchaseOrderItemId, row._sum]),
  );
  for (const item of items) {
    const sum = byItem.get(item.id);
    const quantityReceived = sum?.quantityReceived ?? zero().toString();
    const quantityRejected = sum?.quantityRejected ?? zero().toString();
    await transaction.purchaseOrderItemBalance.upsert({
      where: { purchaseOrderItemId: item.id },
      create: {
        purchaseOrderItemId: item.id,
        quantityReceived,
        quantityRejected,
      },
      update: { quantityReceived, quantityRejected },
    });
  }
}
