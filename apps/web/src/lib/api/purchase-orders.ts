import { type GoodsReceipt, parseGoodsReceipt } from "./goods-receipts";
import { type ApiClient, queryString } from "./http";
import { type Invoice, parseInvoice } from "./invoices";
import { type Page, Reader, parsePage } from "./reader";

export type PurchaseOrderStatus =
  | "DRAFT"
  | "OPEN"
  | "PARTIALLY_RECEIVED"
  | "CLOSED"
  | "CANCELLED";

export interface PurchaseOrderSummary {
  id: string;
  orderNumber: string;
  vendor: { id: string; name: string } | null;
  status: string;
  origin: string;
  currencyCode: string;
  orderedAt: string;
  expectedAt: string | null;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  version: number;
}

export interface PurchaseOrderLine {
  id: string;
  lineNumber: number;
  productCode: string | null;
  description: string;
  unitOfMeasure: string;
  quantity: string;
  unitPrice: string;
  taxRate: string | null;
  lineSubtotal: string;
  taxAmount: string;
  lineTotal: string;
  quantityReceived: string;
  quantityRejected: string;
  quantityInvoiced: string;
  quantityPending: string;
  receiptProgress: string;
}

export interface PurchaseOrderDetail extends PurchaseOrderSummary {
  vendor: { id: string; name: string; taxIdentifier: string | null };
  notes: string | null;
  createdAt: string;
  issuedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  closedAt: string | null;
  closeReason: string | null;
  receiptProgress: string;
  hasOverReceipt: boolean;
  /** Computed by the server from state, origin and rules; the UI only reads it. */
  allowedActions: string[];
  lines: PurchaseOrderLine[];
}

export interface PurchaseOrderLineInput {
  lineNumber: number;
  productCode?: string;
  description: string;
  quantity: string;
  unitOfMeasure?: string;
  unitPrice: string;
  taxRate?: string;
}

export interface PurchaseOrderInput {
  vendorId: string;
  orderNumber: string;
  currencyCode: string;
  orderedAt?: string;
  expectedAt?: string;
  notes?: string;
  lines: PurchaseOrderLineInput[];
}

export interface PurchaseOrderHeaderUpdate {
  orderNumber?: string;
  currencyCode?: string;
  orderedAt?: string;
  expectedAt?: string | null;
  notes?: string | null;
}

function parseSummary(reader: Reader): PurchaseOrderSummary {
  const vendor = reader.optObj("vendor");
  return {
    id: reader.str("id"),
    orderNumber: reader.str("orderNumber"),
    vendor: vendor
      ? { id: vendor.str("id"), name: vendor.str("name") }
      : null,
    status: reader.str("status"),
    origin: reader.str("origin"),
    currencyCode: reader.str("currencyCode"),
    orderedAt: reader.str("orderedAt"),
    expectedAt: reader.optStr("expectedAt"),
    subtotal: reader.str("subtotal"),
    taxAmount: reader.str("taxAmount"),
    totalAmount: reader.str("totalAmount"),
    version: reader.int("version"),
  };
}

function parseLine(reader: Reader): PurchaseOrderLine {
  return {
    id: reader.str("id"),
    lineNumber: reader.int("lineNumber"),
    productCode: reader.optStr("productCode"),
    description: reader.str("description"),
    unitOfMeasure: reader.str("unitOfMeasure"),
    quantity: reader.str("quantity"),
    unitPrice: reader.str("unitPrice"),
    taxRate: reader.optStr("taxRate"),
    lineSubtotal: reader.str("lineSubtotal"),
    taxAmount: reader.str("taxAmount"),
    lineTotal: reader.str("lineTotal"),
    quantityReceived: reader.str("quantityReceived"),
    quantityRejected: reader.str("quantityRejected"),
    quantityInvoiced: reader.str("quantityInvoiced"),
    quantityPending: reader.str("quantityPending"),
    receiptProgress: reader.str("receiptProgress"),
  };
}

export function parsePurchaseOrderDetail(reader: Reader): PurchaseOrderDetail {
  const summary = parseSummary(reader);
  const vendor = reader.obj("vendor");
  return {
    ...summary,
    vendor: {
      id: vendor.str("id"),
      name: vendor.str("name"),
      taxIdentifier: vendor.optStr("taxIdentifier"),
    },
    notes: reader.optStr("notes"),
    createdAt: reader.str("createdAt"),
    issuedAt: reader.optStr("issuedAt"),
    cancelledAt: reader.optStr("cancelledAt"),
    cancellationReason: reader.optStr("cancellationReason"),
    closedAt: reader.optStr("closedAt"),
    closeReason: reader.optStr("closeReason"),
    receiptProgress: reader.str("receiptProgress"),
    hasOverReceipt: reader.bool("hasOverReceipt"),
    allowedActions: reader.strArr("allowedActions"),
    lines: reader.arr("lines").map(parseLine),
  };
}

const base = "/api/purchase-orders";
const path = (id: string) => `${base}/${encodeURIComponent(id)}`;

export async function listPurchaseOrders(
  client: ApiClient,
  query: {
    page: number;
    pageSize: number;
    status?: string;
    vendorId?: string;
    orderNumber?: string;
    origin?: string;
  },
): Promise<Page<PurchaseOrderSummary>> {
  return parsePage(
    await client(`${base}${queryString(query)}`),
    parseSummary,
  );
}

export async function getPurchaseOrder(
  client: ApiClient,
  id: string,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(Reader.of(await client(path(id))));
}

export async function createPurchaseOrder(
  client: ApiClient,
  input: PurchaseOrderInput,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(await client(base, { method: "POST", body: input })),
  );
}

export async function updatePurchaseOrder(
  client: ApiClient,
  id: string,
  version: number,
  input: PurchaseOrderHeaderUpdate,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(
      await client(path(id), {
        method: "PATCH",
        body: input,
        ifMatchVersion: version,
      }),
    ),
  );
}

export async function replacePurchaseOrderLines(
  client: ApiClient,
  id: string,
  version: number,
  lines: PurchaseOrderLineInput[],
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(
      await client(`${path(id)}/lines`, {
        method: "PUT",
        body: { lines },
        ifMatchVersion: version,
      }),
    ),
  );
}

export async function issuePurchaseOrder(
  client: ApiClient,
  id: string,
  version: number,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(
      await client(`${path(id)}/issue`, {
        method: "POST",
        ifMatchVersion: version,
      }),
    ),
  );
}

export async function cancelPurchaseOrder(
  client: ApiClient,
  id: string,
  version: number,
  reason: string,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(
      await client(`${path(id)}/cancel`, {
        method: "POST",
        body: { reason },
        ifMatchVersion: version,
      }),
    ),
  );
}

export async function closePurchaseOrder(
  client: ApiClient,
  id: string,
  version: number,
  reason: string,
): Promise<PurchaseOrderDetail> {
  return parsePurchaseOrderDetail(
    Reader.of(
      await client(`${path(id)}/close`, {
        method: "POST",
        body: { reason },
        ifMatchVersion: version,
      }),
    ),
  );
}

export async function listOrderReceipts(
  client: ApiClient,
  id: string,
): Promise<Page<GoodsReceipt>> {
  return parsePage(
    await client(`${path(id)}/goods-receipts?page=1&pageSize=100`),
    parseGoodsReceipt,
  );
}

export async function listOrderInvoices(
  client: ApiClient,
  id: string,
): Promise<Page<Invoice>> {
  return parsePage(
    await client(`${path(id)}/invoices?page=1&pageSize=100`),
    parseInvoice,
  );
}
