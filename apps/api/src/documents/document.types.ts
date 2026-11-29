export type InvoiceDocumentFormat = 'PDF' | 'XML';

export interface ExtractedInvoiceItem {
  productIdentifier: string | null;
  description: string | null;
  quantity: string | null;
  unitOfMeasure: string | null;
  unitPrice: string | null;
  /** Net amount of the line (UBL LineExtensionAmount), before tax. */
  lineTotal: string | null;
  /** Tax the document printed for this line, only when it printed one. */
  taxAmount?: string | null;
  /** Tax rate (percentage) printed for this line, only when it printed one. */
  taxRate?: string | null;
}

export interface ExtractedInvoiceData {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currencyCode: string | null;
  vendor: {
    taxIdentifier: string | null;
    name: string | null;
  };
  buyer: {
    taxIdentifier: string | null;
    name: string | null;
  };
  subtotal: string | null;
  taxAmount: string | null;
  /** The single tax rate the document declares; absent when it has several. */
  taxRate?: string | null;
  totalAmount: string | null;
  items: ExtractedInvoiceItem[];
  textPreview?: string;
}

export interface InvoiceExtraction {
  data: ExtractedInvoiceData;
  warnings: string[];
}

export type InvoiceDocumentState = 'READY' | 'NEEDS_REVIEW' | 'FAILED';

export function getExtractionState(
  extraction: InvoiceExtraction,
): InvoiceDocumentState {
  const { data } = extraction;
  const requiredHeaderValues = [
    data.invoiceNumber,
    data.invoiceDate,
    data.currencyCode,
    data.vendor.taxIdentifier,
    data.vendor.name,
    data.subtotal,
    data.taxAmount,
    data.totalAmount,
  ];
  const hasCompleteItems =
    data.items.length > 0 &&
    data.items.every(
      (item) =>
        item.description !== null &&
        item.quantity !== null &&
        item.unitPrice !== null &&
        item.lineTotal !== null,
    );

  return requiredHeaderValues.every((value) => value !== null) &&
    hasCompleteItems
    ? 'READY'
    : 'NEEDS_REVIEW';
}
