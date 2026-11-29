import {
  type ExactDecimalValue,
  roundMoney,
  sumDecimals,
  toDecimal,
  zero,
} from '../../common/money.js';

export interface PurchaseOrderLineAmountsInput {
  quantity: string;
  unitPrice: string;
  /** Percentage, e.g. "19". Null means the rate is unknown and no tax is computed. */
  taxRate: string | null;
}

export interface PurchaseOrderLineAmounts {
  lineSubtotal: ExactDecimalValue;
  taxAmount: ExactDecimalValue;
  lineTotal: ExactDecimalValue;
}

export interface PurchaseOrderTotals {
  subtotal: ExactDecimalValue;
  taxAmount: ExactDecimalValue;
  totalAmount: ExactDecimalValue;
}

/**
 * Line amounts are rounded ROUND_HALF_UP to four decimals at each step:
 * subtotal = round(quantity x unitPrice); tax = round(subtotal x rate / 100).
 * Header totals are the sum of the already rounded lines, which is the same
 * order the matching engine uses for invoices.
 */
export function calculateLineAmounts(
  input: PurchaseOrderLineAmountsInput,
): PurchaseOrderLineAmounts {
  const lineSubtotal = roundMoney(
    toDecimal(input.quantity, 'quantity').times(
      toDecimal(input.unitPrice, 'unitPrice'),
    ),
  );
  const taxAmount =
    input.taxRate === null
      ? zero()
      : roundMoney(
          lineSubtotal.times(toDecimal(input.taxRate, 'taxRate')).div(100),
        );
  return { lineSubtotal, taxAmount, lineTotal: lineSubtotal.plus(taxAmount) };
}

export function calculateTotals(
  lines: PurchaseOrderLineAmounts[],
): PurchaseOrderTotals {
  const subtotal = sumDecimals(lines.map((line) => line.lineSubtotal));
  const taxAmount = sumDecimals(lines.map((line) => line.taxAmount));
  return { subtotal, taxAmount, totalAmount: subtotal.plus(taxAmount) };
}
