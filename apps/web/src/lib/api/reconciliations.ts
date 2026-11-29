import { type ApiClient, queryString } from "./http";
import { type Page, Reader, parsePage } from "./reader";

export interface Discrepancy {
  id: string;
  type: string;
  code: string | null;
  severity: string;
  status: string;
  description: string;
  /** Absolute difference as a decimal string, in `currencyCode`. */
  absoluteDifference: string | null;
  currencyCode: string | null;
  expectedValue: string;
  actualValue: string;
  /** Stable key of the finding, used to tie it to an evidence line. */
  findingKey: string | null;
  reconciliationId: string | null;
  invoice: { id: string; invoiceNumber: string } | null;
  purchaseOrder: { id: string; orderNumber: string } | null;
}

export type ReviewableStatus = "ACKNOWLEDGED" | "RESOLVED" | "FALSE_POSITIVE";

export interface EvidenceReceipt {
  id: string;
  receiptNumber: string | null;
  quantityReceived: string;
  quantityRejected: string;
}

export interface LineEvidenceDetail {
  productCode: string | null;
  description: string;
  quantity: {
    ordered: string | null;
    received: string | null;
    rejected: string | null;
    previouslyInvoiced: string | null;
    invoiced: string;
    cumulativeInvoiced: string | null;
    outstandingToInvoice: string | null;
  };
  unitPrice: {
    purchaseOrder: string | null;
    invoice: string;
    difference: string | null;
  };
  tax: {
    purchaseOrderRate: string | null;
    expected: string | null;
    invoiced: string;
  };
  amounts: {
    expectedNet: string | null;
    invoicedNet: string;
    lineTotal: string;
    currencyCode: string;
  };
  goodsReceipts: EvidenceReceipt[];
  findingKeys: string[];
}

export interface EvidenceLine {
  lineNumber: number;
  invoiceItemId: string | null;
  purchaseOrderItemId: string | null;
  identificationMethod: string;
  lineStatus: string;
  evidence: LineEvidenceDetail;
}

export interface ReconciliationEvidence {
  reconciliationId: string;
  status: string;
  matchStatus: string | null;
  engineVersion: string | null;
  reconciledAt: string | null;
  evidenceAvailable: boolean;
  invoice: {
    id: string;
    invoiceNumber: string;
    currencyCode: string;
    taxResolutionStatus: string;
  };
  purchaseOrder: { id: string; orderNumber: string } | null;
  tolerancePolicy: { name: string; version: number } | null;
  goodsReceipts: Array<{
    id: string;
    receiptNumber: string;
    receivedAt: string;
    status: string;
  }>;
  lines: EvidenceLine[];
  discrepancies: Discrepancy[];
}

export function parseDiscrepancy(reader: Reader): Discrepancy {
  const details = reader.optObj("details");
  const reconciliation = reader.optObj("reconciliation");
  const invoice = reader.optObj("invoiceReference");
  const order = reader.optObj("purchaseOrderReference");
  return {
    id: reader.str("id"),
    type: reader.str("type"),
    code: reader.optStr("code"),
    severity: reader.str("severity"),
    status: reader.str("status"),
    description: reader.str("description"),
    absoluteDifference: reader.optStr("absoluteDifference"),
    currencyCode: reader.optStr("currencyCode"),
    expectedValue: reader.str("expectedValue"),
    actualValue: reader.str("actualValue"),
    findingKey: details ? details.optStr("key") : null,
    reconciliationId: reconciliation ? reconciliation.str("id") : null,
    invoice: invoice
      ? { id: invoice.str("id"), invoiceNumber: invoice.str("invoiceNumber") }
      : null,
    purchaseOrder: order
      ? { id: order.str("id"), orderNumber: order.str("orderNumber") }
      : null,
  };
}

function parseEvidence(reader: Reader): LineEvidenceDetail {
  const quantity = reader.obj("quantity");
  const unitPrice = reader.obj("unitPrice");
  const tax = reader.obj("tax");
  const amounts = reader.obj("amounts");
  return {
    productCode: reader.optStr("productCode"),
    description: reader.str("description"),
    quantity: {
      ordered: quantity.optStr("ordered"),
      received: quantity.optStr("received"),
      rejected: quantity.optStr("rejected"),
      previouslyInvoiced: quantity.optStr("previouslyInvoiced"),
      invoiced: quantity.str("invoiced"),
      cumulativeInvoiced: quantity.optStr("cumulativeInvoiced"),
      outstandingToInvoice: quantity.optStr("outstandingToInvoice"),
    },
    unitPrice: {
      purchaseOrder: unitPrice.optStr("purchaseOrder"),
      invoice: unitPrice.str("invoice"),
      difference: unitPrice.optStr("difference"),
    },
    tax: {
      purchaseOrderRate: tax.optStr("purchaseOrderRate"),
      expected: tax.optStr("expected"),
      invoiced: tax.str("invoiced"),
    },
    amounts: {
      expectedNet: amounts.optStr("expectedNet"),
      invoicedNet: amounts.str("invoicedNet"),
      lineTotal: amounts.str("lineTotal"),
      currencyCode: amounts.str("currencyCode"),
    },
    goodsReceipts: reader.arr("goodsReceipts").map((receipt) => ({
      id: receipt.str("id"),
      receiptNumber: receipt.optStr("receiptNumber"),
      quantityReceived: receipt.str("quantityReceived"),
      quantityRejected: receipt.str("quantityRejected"),
    })),
    findingKeys: reader.strArr("findingKeys"),
  };
}

export function parseReconciliationEvidence(
  reader: Reader,
): ReconciliationEvidence {
  const invoice = reader.obj("invoice");
  const order = reader.optObj("purchaseOrder");
  const policy = reader.optObj("tolerancePolicy");
  return {
    reconciliationId: reader.str("reconciliationId"),
    status: reader.str("status"),
    matchStatus: reader.optStr("matchStatus"),
    engineVersion: reader.optStr("engineVersion"),
    reconciledAt: reader.optStr("reconciledAt"),
    evidenceAvailable: reader.bool("evidenceAvailable"),
    invoice: {
      id: invoice.str("id"),
      invoiceNumber: invoice.str("invoiceNumber"),
      currencyCode: invoice.str("currencyCode"),
      taxResolutionStatus: invoice.str("taxResolutionStatus"),
    },
    purchaseOrder: order
      ? { id: order.str("id"), orderNumber: order.str("orderNumber") }
      : null,
    tolerancePolicy: policy
      ? { name: policy.str("name"), version: policy.int("version") }
      : null,
    goodsReceipts: reader.arr("goodsReceipts").map((receipt) => ({
      id: receipt.str("id"),
      receiptNumber: receipt.str("receiptNumber"),
      receivedAt: receipt.str("receivedAt"),
      status: receipt.str("status"),
    })),
    lines: reader.arr("lines").map((line) => ({
      lineNumber: line.int("lineNumber"),
      invoiceItemId: line.optStr("invoiceItemId"),
      purchaseOrderItemId: line.optStr("purchaseOrderItemId"),
      identificationMethod: line.str("identificationMethod"),
      lineStatus: line.str("lineStatus"),
      evidence: parseEvidence(line.obj("evidence")),
    })),
    discrepancies: reader.arr("discrepancies").map(parseDiscrepancy),
  };
}

/** Runs three-way matching for an invoice and returns the reconciliation id. */
export async function runReconciliation(
  client: ApiClient,
  invoiceId: string,
): Promise<{ id: string; matchStatus: string | null }> {
  const result = Reader.of(
    await client(
      `/api/reconciliations/${encodeURIComponent(invoiceId)}/run`,
      { method: "POST" },
    ),
  );
  return { id: result.str("id"), matchStatus: result.optStr("matchStatus") };
}

export async function getReconciliationEvidence(
  client: ApiClient,
  reconciliationId: string,
): Promise<ReconciliationEvidence> {
  return parseReconciliationEvidence(
    Reader.of(
      await client(
        `/api/reconciliations/${encodeURIComponent(reconciliationId)}/evidence`,
      ),
    ),
  );
}

export async function listDiscrepancies(
  client: ApiClient,
  query: { page: number; pageSize: number },
): Promise<Page<Discrepancy>> {
  return parsePage(
    await client(`/api/discrepancies${queryString(query)}`),
    parseDiscrepancy,
  );
}

export async function reviewDiscrepancy(
  client: ApiClient,
  discrepancyId: string,
  status: ReviewableStatus,
): Promise<void> {
  await client(
    `/api/discrepancies/${encodeURIComponent(discrepancyId)}/status`,
    { method: "PATCH", body: { status } },
  );
}
