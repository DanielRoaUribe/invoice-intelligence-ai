import type { Prisma } from '../generated/prisma/client.js';

/**
 * Serialises every operation that changes the quantities of one purchase
 * order (receipts, reversals, invoice association and reconciliation). The
 * lock is transaction-scoped and released on commit or rollback. It MUST be
 * taken before reading the rows the operation depends on.
 */
export async function lockPurchaseOrder(
  transaction: Prisma.TransactionClient,
  purchaseOrderId: string,
): Promise<void> {
  await transaction.$queryRaw<{ acquired: number }[]>`
    SELECT 1::int AS acquired
    FROM (
      SELECT pg_advisory_xact_lock(hashtextextended(${`po:${purchaseOrderId}`}, 0))
    ) AS lock_result
  `;
}

/** Locks several orders in ascending id order to avoid deadlocks. */
export async function lockPurchaseOrders(
  transaction: Prisma.TransactionClient,
  purchaseOrderIds: string[],
): Promise<void> {
  for (const id of [...new Set(purchaseOrderIds)].sort()) {
    await lockPurchaseOrder(transaction, id);
  }
}
