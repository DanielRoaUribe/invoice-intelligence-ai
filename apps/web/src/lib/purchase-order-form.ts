import type { PurchaseOrderLineInput } from "./api/purchase-orders.ts";
import { FORMAT_PATTERNS, isPositiveDecimalText } from "./format.ts";

/**
 * Form model of a purchase order. It only checks the *format* of what the
 * user typed. Totals, taxes, uniqueness and every business rule are computed
 * and enforced by the API; nothing financial is calculated here.
 */
export interface LineDraft {
  key: string;
  productCode: string;
  description: string;
  unitOfMeasure: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
}

export interface HeaderDraft {
  vendorId: string;
  orderNumber: string;
  currencyCode: string;
  orderedAt: string;
  expectedAt: string;
  notes: string;
}

export type LineField = "description" | "productCode" | "unitOfMeasure" | "quantity" | "unitPrice" | "taxRate";
export type HeaderField = keyof HeaderDraft;

export interface PurchaseOrderFormErrors {
  header: Partial<Record<HeaderField, string>>;
  lines: Array<Partial<Record<LineField, string>>>;
  /** Set when there are no lines at all. */
  lineList: string | null;
  hasErrors: boolean;
}

let keyCounter = 0;

export function emptyLine(): LineDraft {
  keyCounter += 1;
  return {
    key: `line-${keyCounter}`,
    productCode: "",
    description: "",
    unitOfMeasure: "EA",
    quantity: "",
    unitPrice: "",
    taxRate: "0",
  };
}

export function validatePurchaseOrderForm(
  header: HeaderDraft,
  lines: LineDraft[],
  options: { requireVendor: boolean },
): PurchaseOrderFormErrors {
  const headerErrors: Partial<Record<HeaderField, string>> = {};
  if (options.requireVendor && !header.vendorId) {
    headerErrors.vendorId = "Selecciona un proveedor.";
  }
  if (!FORMAT_PATTERNS.orderNumber.test(header.orderNumber.trim())) {
    headerErrors.orderNumber =
      "Usa letras, números y . _ / - (hasta 100 caracteres).";
  }
  if (!FORMAT_PATTERNS.currency.test(header.currencyCode)) {
    headerErrors.currencyCode = "Usa un código de tres letras mayúsculas, por ejemplo COP.";
  }
  if (
    header.orderedAt &&
    header.expectedAt &&
    header.expectedAt < header.orderedAt
  ) {
    headerErrors.expectedAt = "La fecha esperada no puede ser anterior a la de emisión.";
  }

  const lineErrors = lines.map((line) => {
    const errors: Partial<Record<LineField, string>> = {};
    if (!line.description.trim()) {
      errors.description = "Describe el artículo.";
    } else if (line.description.trim().length > 500) {
      errors.description = "Máximo 500 caracteres.";
    }
    if (line.productCode.trim() && !FORMAT_PATTERNS.productCode.test(line.productCode.trim())) {
      errors.productCode = "Letras, números y . _ / - (hasta 64).";
    }
    if (line.unitOfMeasure.trim() && !/^[A-Za-z0-9]{1,20}$/.test(line.unitOfMeasure.trim())) {
      errors.unitOfMeasure = "Hasta 20 letras o números.";
    }
    if (!isPositiveDecimalText(line.quantity.trim())) {
      errors.quantity = "Cantidad mayor que cero, hasta 4 decimales.";
    }
    if (!FORMAT_PATTERNS.money.test(line.unitPrice.trim())) {
      errors.unitPrice = "Precio con hasta 4 decimales.";
    }
    if (line.taxRate.trim() && !FORMAT_PATTERNS.rate.test(line.taxRate.trim())) {
      errors.taxRate = "Porcentaje entre 0 y 100.";
    }
    return errors;
  });

  const lineList = lines.length === 0 ? "Agrega al menos una línea." : null;
  const hasErrors =
    Object.keys(headerErrors).length > 0 ||
    lineErrors.some((errors) => Object.keys(errors).length > 0) ||
    lineList !== null;
  return { header: headerErrors, lines: lineErrors, lineList, hasErrors };
}

/** Payload lines: numbered by position, optional fields omitted when empty. */
export function toLineInputs(lines: LineDraft[]): PurchaseOrderLineInput[] {
  return lines.map((line, index) => ({
    lineNumber: index + 1,
    description: line.description.trim(),
    quantity: line.quantity.trim(),
    unitPrice: line.unitPrice.trim(),
    ...(line.productCode.trim() ? { productCode: line.productCode.trim() } : {}),
    ...(line.unitOfMeasure.trim() ? { unitOfMeasure: line.unitOfMeasure.trim() } : {}),
    ...(line.taxRate.trim() ? { taxRate: line.taxRate.trim() } : {}),
  }));
}
