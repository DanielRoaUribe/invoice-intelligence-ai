import { Prisma } from '../generated/prisma/client.js';
import type { MatchingFinding } from './matching/matching-engine.js';

export interface InvoiceReference {
  id: string;
  invoiceNumber: string;
}

export interface PurchaseOrderReference {
  id: string;
  orderNumber: string;
}

export interface DiscrepancyReferences {
  invoice: InvoiceReference | null;
  purchaseOrder: PurchaseOrderReference | null;
}

type JsonRecord = { [key: string]: Prisma.JsonValue };

function isJsonRecord(
  value: Prisma.JsonValue | null | undefined,
): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(record: JsonRecord, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      return value;
    }
  }
  return null;
}

function isDecimalString(value: string | null): value is string {
  return value !== null && /^[+-]?\d+(\.\d+)?$/.test(value);
}

export function formatCurrencyAmount(
  amount: string,
  currencyCode: string,
): string {
  const [whole, fraction] = new Prisma.Decimal(amount).toFixed(4).split('.');
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currencyCode.trim().toUpperCase()} ${groupedWhole}.${fraction}`;
}

export function serializeFinding(
  finding: MatchingFinding,
  references: DiscrepancyReferences,
) {
  const expectedValue =
    finding.details.expectedValue ??
    finding.details.expectedAmount ??
    finding.details.expectedUnitPrice ??
    finding.details.receivedQuantity ??
    finding.details.expectedCurrency ??
    finding.details.expectedVendorId ??
    'A matching source value';
  const actualValue =
    finding.details.actualValue ??
    finding.details.invoicedAmount ??
    finding.details.actualUnitPrice ??
    finding.details.invoicedQuantity ??
    finding.details.actualCurrency ??
    finding.details.actualVendorId ??
    finding.details.description ??
    'No comparable source value';
  const expectedAmountRaw =
    finding.details.expectedAmount ??
    (finding.type !== 'QUANTITY_MISMATCH' &&
    isDecimalString(finding.details.expectedValue ?? null)
      ? finding.details.expectedValue
      : null);
  const actualAmountRaw =
    finding.details.invoicedAmount ??
    (finding.type !== 'QUANTITY_MISMATCH' &&
    isDecimalString(finding.details.actualValue ?? null)
      ? finding.details.actualValue
      : null);
  const currencyCode = finding.currencyCode?.trim().toUpperCase() ?? null;

  return {
    ...finding,
    expectedValue,
    actualValue,
    absoluteDifference: finding.amountDifference,
    formattedAmounts: {
      expected: expectedAmountRaw && currencyCode
        ? formatCurrencyAmount(expectedAmountRaw, currencyCode)
        : null,
      actual: actualAmountRaw && currencyCode
        ? formatCurrencyAmount(actualAmountRaw, currencyCode)
        : null,
      absoluteDifference:
        finding.amountDifference && currencyCode
          ? formatCurrencyAmount(finding.amountDifference, currencyCode)
          : null,
    },
    invoiceReference: references.invoice,
    purchaseOrderReference: references.purchaseOrder,
  };
}

export function serializeDiscrepancy<
  T extends {
    details: Prisma.JsonValue | null;
    amountDifference: Prisma.Decimal | null;
    currencyCode: string | null;
    description: string;
  },
>(discrepancy: T, references: DiscrepancyReferences) {
  const root = isJsonRecord(discrepancy.details) ? discrepancy.details : null;
  const values =
    root && isJsonRecord(root.values) ? root.values : root;
  const code =
    root && typeof root.code === 'string' ? root.code : '';
  const expectedValue = values
    ? stringValue(
        values,
        'expectedValue',
        'expectedAmount',
        'expectedUnitPrice',
        'receivedQuantity',
        'expectedCurrency',
        'expectedVendorId',
        'purchaseOrderQuantity',
      )
    : null;
  const actualValue = values
    ? stringValue(
        values,
        'actualValue',
        'invoicedAmount',
        'actualUnitPrice',
        'invoicedQuantity',
        'actualCurrency',
        'actualVendorId',
        'description',
      )
    : null;
  const amountDifference =
    discrepancy.amountDifference?.toFixed(4) ?? null;
  const currencyCode = discrepancy.currencyCode?.trim().toUpperCase() ?? null;
  const expectedAmountRaw = values
    ? stringValue(values, 'expectedAmount') ??
      (code !== 'INVOICED_QUANTITY_BELOW_RECEIVED' &&
      isDecimalString(stringValue(values, 'expectedValue'))
        ? stringValue(values, 'expectedValue')
        : null)
    : null;
  const actualAmountRaw = values
    ? stringValue(values, 'invoicedAmount') ??
      (code !== 'INVOICED_QUANTITY_BELOW_RECEIVED' &&
      isDecimalString(stringValue(values, 'actualValue'))
        ? stringValue(values, 'actualValue')
        : null)
    : null;

  return {
    ...discrepancy,
    expectedValue:
      expectedValue ??
      (code === 'UNMATCHED_INVOICE_ITEM'
        ? 'A unique matching purchase-order line'
        : 'A matching source value'),
    actualValue:
      actualValue ??
      (code === 'UNMATCHED_INVOICE_ITEM'
        ? 'No unique purchase-order line matched'
        : 'No comparable source value'),
    absoluteDifference: amountDifference,
    formattedAmounts: {
      expected: expectedAmountRaw && currencyCode
        ? formatCurrencyAmount(expectedAmountRaw, currencyCode)
        : null,
      actual: actualAmountRaw && currencyCode
        ? formatCurrencyAmount(actualAmountRaw, currencyCode)
        : null,
      absoluteDifference:
        amountDifference && currencyCode
          ? formatCurrencyAmount(amountDifference, currencyCode)
          : null,
    },
    currencyCode,
    explanation: discrepancy.description,
    invoiceReference: references.invoice,
    purchaseOrderReference: references.purchaseOrder,
  };
}
