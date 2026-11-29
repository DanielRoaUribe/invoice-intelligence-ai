import { type ApiClient, queryString } from "./http";
import { type Page, Reader, parsePage } from "./reader";

export type GoodsReceiptStatus = "DRAFT" | "RECEIVED" | "REJECTED" | "REVERSED";

export interface GoodsReceiptItem {
  id: string;
  lineNumber: number;
  purchaseOrderItemId: string;
  description: string;
  quantityReceived: string;
  quantityRejected: string;
  unitOfMeasure: string;
  notes: string | null;
}

export interface GoodsReceipt {
  id: string;
  receiptNumber: string;
  status: string;
  origin: string;
  purchaseOrderId: string;
  receivedAt: string;
  notes: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  items: GoodsReceiptItem[];
}

export interface GoodsReceiptLineInput {
  purchaseOrderItemId: string;
  quantityReceived: string;
  quantityRejected?: string;
  notes?: string;
}

export interface GoodsReceiptInput {
  purchaseOrderId: string;
  receiptNumber: string;
  receivedAt?: string;
  notes?: string;
  receiveImmediately: boolean;
  lines: GoodsReceiptLineInput[];
}

function parseItem(reader: Reader): GoodsReceiptItem {
  return {
    id: reader.str("id"),
    lineNumber: reader.int("lineNumber"),
    purchaseOrderItemId: reader.str("purchaseOrderItemId"),
    description: reader.str("description"),
    quantityReceived: reader.str("quantityReceived"),
    quantityRejected: reader.str("quantityRejected"),
    unitOfMeasure: reader.str("unitOfMeasure"),
    notes: reader.optStr("notes"),
  };
}

export function parseGoodsReceipt(reader: Reader): GoodsReceipt {
  return {
    id: reader.str("id"),
    receiptNumber: reader.str("receiptNumber"),
    status: reader.str("status"),
    origin: reader.str("origin"),
    purchaseOrderId: reader.str("purchaseOrderId"),
    receivedAt: reader.str("receivedAt"),
    notes: reader.optStr("notes"),
    reversedAt: reader.optStr("reversedAt"),
    reversalReason: reader.optStr("reversalReason"),
    items: reader.arr("items").map(parseItem),
  };
}

/** The API answers 201 for a new receipt and 200 for an idempotent replay. */
export async function createGoodsReceipt(
  client: ApiClient,
  input: GoodsReceiptInput,
): Promise<GoodsReceipt> {
  return parseGoodsReceipt(
    Reader.of(await client("/api/goods-receipts", { method: "POST", body: input })),
  );
}

export async function receiveGoodsReceipt(
  client: ApiClient,
  goodsReceiptId: string,
): Promise<GoodsReceipt> {
  return parseGoodsReceipt(
    Reader.of(
      await client(
        `/api/goods-receipts/${encodeURIComponent(goodsReceiptId)}/receive`,
        { method: "POST" },
      ),
    ),
  );
}

export async function reverseGoodsReceipt(
  client: ApiClient,
  goodsReceiptId: string,
  reason: string,
): Promise<GoodsReceipt> {
  return parseGoodsReceipt(
    Reader.of(
      await client(
        `/api/goods-receipts/${encodeURIComponent(goodsReceiptId)}/reverse`,
        { method: "POST", body: { reason } },
      ),
    ),
  );
}

export async function listGoodsReceipts(
  client: ApiClient,
  query: { page: number; pageSize: number; purchaseOrderId?: string; status?: string },
): Promise<Page<GoodsReceipt>> {
  return parsePage(
    await client(`/api/goods-receipts${queryString(query)}`),
    parseGoodsReceipt,
  );
}
