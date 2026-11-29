import { type ApiClient, queryString } from "./http";
import { type Page, Reader, parsePage } from "./reader";

export interface InvoiceItem {
  id: string;
  lineNumber: number;
  purchaseOrderItemId: string | null;
  productCode: string | null;
  description: string;
  quantity: string;
  unitOfMeasure: string;
  unitPrice: string;
  netAmount: string | null;
  taxRate: string | null;
  originalTaxAmount: string | null;
  taxAmount: string;
  taxSource: string | null;
  lineTotal: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  status: string;
  currencyCode: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  taxResolution: { status: string; method: string | null };
  vendorId: string;
  vendorName: string | null;
  purchaseOrder: { id: string; orderNumber: string } | null;
  sourceSystem: string;
  latestReconciliation: {
    id: string;
    status: string;
    matchStatus: string | null;
    reconciledAt: string | null;
  } | null;
  /** Present on detail reads only. */
  items: InvoiceItem[] | null;
}

export interface InvoiceLineLink {
  invoiceItemId: string;
  /** null clears an explicit link so the line is identified automatically. */
  purchaseOrderItemId: string | null;
}

function parseItem(reader: Reader): InvoiceItem {
  return {
    id: reader.str("id"),
    lineNumber: reader.int("lineNumber"),
    purchaseOrderItemId: reader.optStr("purchaseOrderItemId"),
    productCode: reader.optStr("productCode"),
    description: reader.str("description"),
    quantity: reader.str("quantity"),
    unitOfMeasure: reader.str("unitOfMeasure"),
    unitPrice: reader.str("unitPrice"),
    netAmount: reader.optStr("netAmount"),
    taxRate: reader.optStr("taxRate"),
    originalTaxAmount: reader.optStr("originalTaxAmount"),
    taxAmount: reader.str("taxAmount"),
    taxSource: reader.optStr("taxSource"),
    lineTotal: reader.str("lineTotal"),
  };
}

export function parseInvoice(reader: Reader): Invoice {
  const taxResolution = reader.obj("taxResolution");
  const purchaseOrder = reader.optObj("purchaseOrder");
  const latest = reader.optObj("latestReconciliation");
  const vendor = reader.optObj("vendor");
  const items = reader.json("items");
  return {
    id: reader.str("id"),
    invoiceNumber: reader.str("invoiceNumber"),
    invoiceDate: reader.str("invoiceDate"),
    dueDate: reader.optStr("dueDate"),
    status: reader.str("status"),
    currencyCode: reader.str("currencyCode"),
    subtotal: reader.str("subtotal"),
    taxAmount: reader.str("taxAmount"),
    totalAmount: reader.str("totalAmount"),
    taxResolution: {
      status: taxResolution.str("status"),
      method: taxResolution.optStr("method"),
    },
    vendorId: reader.str("vendorId"),
    vendorName: vendor ? vendor.str("name") : null,
    purchaseOrder: purchaseOrder
      ? {
          id: purchaseOrder.str("id"),
          orderNumber: purchaseOrder.str("orderNumber"),
        }
      : null,
    sourceSystem: reader.str("sourceSystem"),
    latestReconciliation: latest
      ? {
          id: latest.str("id"),
          status: latest.str("status"),
          matchStatus: latest.optStr("matchStatus"),
          reconciledAt: latest.optStr("reconciledAt"),
        }
      : null,
    items: Array.isArray(items) ? reader.arr("items").map(parseItem) : null,
  };
}

export async function listInvoices(
  client: ApiClient,
  query: {
    page: number;
    pageSize: number;
    status?: string;
    vendorId?: string;
    purchaseOrderId?: string;
    hasPurchaseOrder?: boolean;
  },
): Promise<Page<Invoice>> {
  return parsePage(
    await client(`/api/invoices${queryString(query)}`),
    parseInvoice,
  );
}

export async function getInvoice(
  client: ApiClient,
  invoiceId: string,
): Promise<Invoice> {
  return parseInvoice(
    Reader.of(await client(`/api/invoices/${encodeURIComponent(invoiceId)}`)),
  );
}

export async function linkInvoicePurchaseOrder(
  client: ApiClient,
  invoiceId: string,
  input: { purchaseOrderId: string; lineLinks?: InvoiceLineLink[] },
): Promise<Invoice> {
  return parseInvoice(
    Reader.of(
      await client(
        `/api/invoices/${encodeURIComponent(invoiceId)}/purchase-order`,
        { method: "PUT", body: input },
      ),
    ),
  );
}
