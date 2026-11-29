import type { GoodsReceiptLineInput } from "./api/goods-receipts.ts";
import { FORMAT_PATTERNS, isPositiveDecimalText } from "./format.ts";

/**
 * Goods-receipt form model. It checks formats and that something was entered;
 * whether a quantity is acceptable (for example, exceeds what was ordered) is
 * decided only by the API.
 */
export interface ReceiptLineDraft {
  purchaseOrderItemId: string;
  received: string;
  rejected: string;
  notes: string;
}

export interface ReceiptLineErrors {
  received?: string;
  rejected?: string;
  notes?: string;
}

export interface ReceiptFormErrors {
  receiptNumber: string | null;
  lines: Record<string, ReceiptLineErrors>;
  /** No line has a received or rejected quantity. */
  nothingToReceive: boolean;
  hasErrors: boolean;
}

const isBlank = (value: string) => value.trim() === "";

/** A line takes part in the receipt when it has a quantity greater than zero. */
export function lineHasQuantity(line: ReceiptLineDraft): boolean {
  return (
    isPositiveDecimalText(line.received.trim()) ||
    isPositiveDecimalText(line.rejected.trim())
  );
}

export function validateReceiptForm(
  receiptNumber: string,
  lines: ReceiptLineDraft[],
): ReceiptFormErrors {
  const lineErrors: Record<string, ReceiptLineErrors> = {};
  for (const line of lines) {
    const errors: ReceiptLineErrors = {};
    if (!isBlank(line.received) && !FORMAT_PATTERNS.quantity.test(line.received.trim())) {
      errors.received = "Cantidad con hasta 4 decimales.";
    }
    if (!isBlank(line.rejected) && !FORMAT_PATTERNS.quantity.test(line.rejected.trim())) {
      errors.rejected = "Cantidad con hasta 4 decimales.";
    }
    if (
      !errors.rejected &&
      isPositiveDecimalText(line.rejected.trim()) &&
      isBlank(line.notes)
    ) {
      errors.notes = "Explica el motivo del rechazo.";
    }
    if (Object.keys(errors).length > 0) {
      lineErrors[line.purchaseOrderItemId] = errors;
    }
  }
  const numberError = FORMAT_PATTERNS.orderNumber.test(receiptNumber.trim())
    ? null
    : "Usa letras, números y . _ / - (hasta 100 caracteres).";
  const nothingToReceive = !lines.some(lineHasQuantity);
  return {
    receiptNumber: numberError,
    lines: lineErrors,
    nothingToReceive,
    hasErrors:
      numberError !== null ||
      Object.keys(lineErrors).length > 0 ||
      nothingToReceive,
  };
}

/** Payload lines: only those with a quantity; zero or empty fields are omitted. */
export function toReceiptLines(lines: ReceiptLineDraft[]): GoodsReceiptLineInput[] {
  return lines.filter(lineHasQuantity).map((line) => ({
    purchaseOrderItemId: line.purchaseOrderItemId,
    quantityReceived: isBlank(line.received) ? "0" : line.received.trim(),
    ...(isPositiveDecimalText(line.rejected.trim())
      ? { quantityRejected: line.rejected.trim() }
      : {}),
    ...(isBlank(line.notes) ? {} : { notes: line.notes.trim() }),
  }));
}
