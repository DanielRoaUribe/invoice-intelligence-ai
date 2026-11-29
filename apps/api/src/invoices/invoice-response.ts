import type { Prisma } from '../generated/prisma/client.js';
import { formatDecimal } from '../common/money.js';

interface InvoiceItemRow {
  id: string;
  lineNumber: number;
  purchaseOrderItemId: string | null;
  productCode: string | null;
  description: string;
  quantity: Prisma.Decimal;
  unitOfMeasure: string;
  unitPrice: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  netAmount: Prisma.Decimal | null;
  taxRate: Prisma.Decimal | null;
  originalTaxAmount: Prisma.Decimal | null;
  taxSource: string | null;
}

interface InvoiceRow {
  id: string;
  vendorId: string;
  purchaseOrderId: string | null;
  invoiceNumber: string;
  invoiceDate: Date;
  dueDate: Date | null;
  status: string;
  currencyCode: string;
  subtotal: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  taxResolutionStatus: string;
  taxResolutionMethod: string | null;
  taxResolutionDetails: Prisma.JsonValue | null;
  sourceSystem: string;
  createdAt: Date;
  updatedAt: Date;
  vendor?: { id: string; name: string } | null;
  purchaseOrder?: { id: string; orderNumber: string } | null;
  items?: InvoiceItemRow[];
  reconciliations?: Array<{
    id: string;
    status: string;
    matchStatus: string | null;
    reconciledAt: Date | null;
  }>;
}

export function serializeInvoice(invoice: InvoiceRow) {
  const latest = invoice.reconciliations?.[0] ?? null;
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    status: invoice.status,
    currencyCode: invoice.currencyCode.trim(),
    subtotal: formatDecimal(invoice.subtotal),
    taxAmount: formatDecimal(invoice.taxAmount),
    totalAmount: formatDecimal(invoice.totalAmount),
    taxResolution: {
      status: invoice.taxResolutionStatus,
      method: invoice.taxResolutionMethod,
      details: invoice.taxResolutionDetails,
    },
    vendorId: invoice.vendorId,
    vendor: invoice.vendor ?? undefined,
    purchaseOrderId: invoice.purchaseOrderId,
    purchaseOrder: invoice.purchaseOrder ?? null,
    sourceSystem: invoice.sourceSystem,
    latestReconciliation: latest
      ? {
          id: latest.id,
          status: latest.status,
          matchStatus: latest.matchStatus,
          reconciledAt: latest.reconciledAt,
        }
      : null,
    items: invoice.items
      ?.slice()
      .sort((left, right) => left.lineNumber - right.lineNumber)
      .map((item) => ({
        id: item.id,
        lineNumber: item.lineNumber,
        purchaseOrderItemId: item.purchaseOrderItemId,
        productCode: item.productCode,
        description: item.description,
        quantity: formatDecimal(item.quantity),
        unitOfMeasure: item.unitOfMeasure,
        unitPrice: formatDecimal(item.unitPrice),
        netAmount: item.netAmount === null ? null : formatDecimal(item.netAmount),
        taxRate: item.taxRate === null ? null : item.taxRate.toFixed(6),
        originalTaxAmount:
          item.originalTaxAmount === null
            ? null
            : formatDecimal(item.originalTaxAmount),
        taxAmount: formatDecimal(item.taxAmount),
        taxSource: item.taxSource,
        lineTotal: formatDecimal(item.lineTotal),
      })),
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
  };
}
