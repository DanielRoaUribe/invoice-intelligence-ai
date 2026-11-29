import type { ApiClient } from "./http";
import { Reader } from "./reader";

/**
 * Counts that the dashboard summary endpoint does not provide, taken from the
 * paginated list endpoints (`totalItems` of a one-row page). Nothing is
 * estimated: each number is a total reported by the API.
 */
export interface ProcurementCounts {
  openPurchaseOrders: number;
  draftPurchaseOrders: number;
  draftReceipts: number;
}

async function totalItems(client: ApiClient, path: string): Promise<number> {
  return Reader.of(await client(path)).obj("pagination").int("totalItems");
}

export async function loadProcurementCounts(
  client: ApiClient,
): Promise<ProcurementCounts> {
  const [openPurchaseOrders, draftPurchaseOrders, draftReceipts] =
    await Promise.all([
      totalItems(client, "/api/purchase-orders?status=OPEN&page=1&pageSize=1"),
      totalItems(client, "/api/purchase-orders?status=DRAFT&page=1&pageSize=1"),
      totalItems(client, "/api/goods-receipts?status=DRAFT&page=1&pageSize=1"),
    ]);
  return { openPurchaseOrders, draftPurchaseOrders, draftReceipts };
}
