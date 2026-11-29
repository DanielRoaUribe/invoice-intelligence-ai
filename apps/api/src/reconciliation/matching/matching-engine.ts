import { Prisma } from '../../generated/prisma/client.js';

const ExactDecimal = Prisma.Decimal.clone({
  precision: 40,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
});
const MONEY_SCALE = 4;

export type ReconciliationOutcome =
  'MATCHED' | 'MISMATCH' | 'PENDING_REVIEW' | 'DUPLICATE';

export type MatchingDiscrepancyType =
  | 'PRICE_MISMATCH'
  | 'QUANTITY_MISMATCH'
  | 'DUPLICATE_INVOICE'
  | 'TAX_MISMATCH'
  | 'MISSING_PURCHASE_ORDER'
  | 'MISSING_GOODS_RECEIPT'
  | 'OTHER';

export type MatchingDiscrepancySeverity =
  'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type MatchStatus =
  'MATCHED' | 'PARTIALLY_MATCHED' | 'DISCREPANCY' | 'NEEDS_REVIEW';

export type IdentificationMethod =
  'EXPLICIT' | 'PRODUCT_CODE' | 'DESCRIPTION' | 'UNIDENTIFIED';

export const ENGINE_VERSION = '2.0.0';

/**
 * Approved tolerances. DEFAULT v1 is zero everywhere: any difference is a
 * finding. No tolerance is ever assumed by the engine itself.
 */
export interface TolerancePolicyForMatching {
  id?: string | null;
  name?: string;
  pricePercent: string;
  priceAbsolute: string;
  quantityPercent: string;
  quantityAbsolute: string;
  taxAbsolute: string;
  totalAbsolute: string;
}

export const ZERO_TOLERANCE_POLICY: TolerancePolicyForMatching = {
  id: null,
  name: 'DEFAULT',
  pricePercent: '0',
  priceAbsolute: '0',
  quantityPercent: '0',
  quantityAbsolute: '0',
  taxAbsolute: '0',
  totalAbsolute: '0',
};

export interface InvoiceLineForMatching {
  id: string;
  lineNumber: number;
  description: string;
  productCode?: string | null;
  purchaseOrderItemId: string | null;
  quantity: string;
  unitPrice: string;
  taxAmount: string;
  lineTotal: string;
}

export interface InvoiceForMatching {
  id: string;
  vendorId: string;
  purchaseOrderId: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  currencyCode: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  items: InvoiceLineForMatching[];
  /** Used only to order invoices deterministically when accumulating. */
  createdAt?: string;
  /** NEEDS_REVIEW: the tax could not be split per line, so tax checks wait. */
  taxResolutionStatus?: 'CONSISTENT' | 'NEEDS_REVIEW';
}

/** Another valid invoice of the same purchase order. */
export interface OtherInvoiceForMatching {
  id: string;
  invoiceDate: string;
  createdAt?: string;
  items: InvoiceLineForMatching[];
}

export interface PurchaseOrderLineForMatching {
  id: string;
  lineNumber: number;
  description: string;
  quantity: string;
  unitPrice: string;
  productCode?: string | null;
  /** Percentage; null or absent means the order does not state a rate. */
  taxRate?: string | null;
}

export interface PurchaseOrderForMatching {
  id: string;
  vendorId: string;
  currencyCode: string;
  items: PurchaseOrderLineForMatching[];
}

export interface GoodsReceiptForMatching {
  id: string;
  receiptNumber?: string;
  vendorId: string;
  items: Array<{
    purchaseOrderItemId: string;
    quantityReceived: string;
    quantityRejected?: string;
  }>;
}

export interface DuplicateInvoiceCandidate {
  id: string;
  vendorId: string;
  invoiceNumber: string;
  invoiceDate: string;
  currencyCode: string;
  totalAmount: string;
}

export interface MatchingInput {
  invoice: InvoiceForMatching;
  purchaseOrder: PurchaseOrderForMatching | null;
  goodsReceipts: GoodsReceiptForMatching[];
  duplicateCandidates: DuplicateInvoiceCandidate[];
  /** Tolerances to apply; defaults to zero tolerance. */
  policy?: TolerancePolicyForMatching;
  /**
   * Other non-rejected invoices of the same purchase order. Those that come
   * earlier in the deterministic allocation order (invoice date, creation
   * time, id) consume quantity before this invoice does.
   */
  otherInvoices?: OtherInvoiceForMatching[];
}

export interface LineEvidence {
  lineNumber: number;
  invoiceItemId: string;
  purchaseOrderItemId: string | null;
  identificationMethod: IdentificationMethod;
  lineStatus: 'MATCHED' | 'NEEDS_REVIEW' | 'DISCREPANCY' | 'UNIDENTIFIED';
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
  goodsReceipts: Array<{
    id: string;
    receiptNumber: string | null;
    quantityReceived: string;
    quantityRejected: string;
  }>;
  findingKeys: string[];
}

export interface MatchingFinding {
  key: string;
  code: string;
  category: Exclude<ReconciliationOutcome, 'MATCHED'>;
  type: MatchingDiscrepancyType;
  severity: MatchingDiscrepancySeverity;
  description: string;
  amountDifference: string | null;
  currencyCode: string | null;
  details: Record<string, string>;
}

export interface MatchingObservation {
  code: 'PARTIAL_RECEIPT';
  description: string;
  details: Record<string, string>;
}

export interface MatchingResult {
  outcome: ReconciliationOutcome;
  /** Precedence: DISCREPANCY > NEEDS_REVIEW > PARTIALLY_MATCHED > MATCHED. */
  matchStatus: MatchStatus;
  engineVersion: string;
  findings: MatchingFinding[];
  observations: MatchingObservation[];
  lines: LineEvidence[];
}

type DecimalValue = InstanceType<typeof ExactDecimal>;
type FindingInput = Omit<MatchingFinding, 'amountDifference'> & {
  amountDifference: DecimalValue | null;
};

function decimal(value: string, field: string): DecimalValue {
  const parsed = new ExactDecimal(value);
  if (!parsed.isFinite()) {
    throw new TypeError(`${field} must be a finite decimal value.`);
  }
  return parsed;
}

function roundMoney(value: DecimalValue): DecimalValue {
  return value.toDecimalPlaces(MONEY_SCALE, ExactDecimal.ROUND_HALF_UP);
}

function moneyString(value: DecimalValue): string {
  return roundMoney(value).toFixed(MONEY_SCALE);
}

function quantityString(value: DecimalValue): string {
  return value.toFixed(MONEY_SCALE);
}

function normalizedDescription(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('en');
}

function normalizedInvoiceNumber(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleUpperCase('en')
    .replace(/[^A-Z0-9]/g, '');
}

function dateOnly(value: string): string {
  return value.slice(0, 10);
}

function normalizedProductCode(value: string | null | undefined): string {
  return (value ?? '').normalize('NFKC').trim().toLocaleUpperCase('en');
}

/** Deterministic allocation order: invoice date, creation time, then id. */
function allocationKey(invoice: {
  id: string;
  invoiceDate: string;
  createdAt?: string;
}): string {
  return `${dateOnly(invoice.invoiceDate)}|${invoice.createdAt ?? ''}|${invoice.id}`;
}

function matchStatusFrom(
  outcome: ReconciliationOutcome,
  observations: MatchingObservation[],
): MatchStatus {
  if (outcome === 'MISMATCH' || outcome === 'DUPLICATE') {
    return 'DISCREPANCY';
  }
  if (outcome === 'PENDING_REVIEW') {
    return 'NEEDS_REVIEW';
  }
  return observations.some((item) => item.code === 'PARTIAL_RECEIPT')
    ? 'PARTIALLY_MATCHED'
    : 'MATCHED';
}

function createFinding(finding: FindingInput): MatchingFinding {
  return {
    ...finding,
    amountDifference:
      finding.amountDifference === null
        ? null
        : moneyString(finding.amountDifference.abs()),
  };
}

function outcomeFromFindings(
  findings: MatchingFinding[],
): ReconciliationOutcome {
  if (findings.some((finding) => finding.category === 'DUPLICATE')) {
    return 'DUPLICATE';
  }
  if (findings.some((finding) => finding.category === 'MISMATCH')) {
    return 'MISMATCH';
  }
  if (findings.some((finding) => finding.category === 'PENDING_REVIEW')) {
    return 'PENDING_REVIEW';
  }
  return 'MATCHED';
}

export class MatchingEngine {
  match(input: MatchingInput): MatchingResult {
    const findings: MatchingFinding[] = [];
    const observations: MatchingObservation[] = [];
    const { invoice, purchaseOrder } = input;
    const currencyCode = invoice.currencyCode.trim().toUpperCase();
    const policy = input.policy ?? ZERO_TOLERANCE_POLICY;
    const identifications = new Map<
      string,
      { itemId: string | null; method: IdentificationMethod }
    >();
    const receivedByItem = new Map<string, DecimalValue>();
    const rejectedByItem = new Map<string, DecimalValue>();
    const receiptsByItem = new Map<string, LineEvidence['goodsReceipts']>();
    const invoicedBeforeByItem = this.previousInvoicedQuantities(input);

    for (const candidate of input.duplicateCandidates) {
      const invoiceNumber = normalizedInvoiceNumber(invoice.invoiceNumber);
      if (
        candidate.id === invoice.id ||
        candidate.vendorId !== invoice.vendorId ||
        candidate.currencyCode.trim().toUpperCase() !== currencyCode ||
        invoiceNumber.length === 0 ||
        normalizedInvoiceNumber(candidate.invoiceNumber) !== invoiceNumber ||
        dateOnly(candidate.invoiceDate) !== dateOnly(invoice.invoiceDate) ||
        !decimal(candidate.totalAmount, 'duplicate candidate total').eq(
          decimal(invoice.totalAmount, 'invoice total'),
        )
      ) {
        continue;
      }

      findings.push(
        createFinding({
          key: `duplicate-invoice:${candidate.id}`,
          code: 'DUPLICATE_INVOICE',
          category: 'DUPLICATE',
          type: 'DUPLICATE_INVOICE',
          severity: 'HIGH',
          description: `This invoice appears to duplicate invoice ${candidate.invoiceNumber}.`,
          amountDifference: decimal(invoice.totalAmount, 'invoice total'),
          currencyCode,
          details: {
            duplicateInvoiceId: candidate.id,
            duplicateInvoiceNumber: candidate.invoiceNumber,
            normalizedInvoiceNumber: invoiceNumber,
            invoiceDate: dateOnly(invoice.invoiceDate),
            invoiceTotal: moneyString(
              decimal(invoice.totalAmount, 'invoice total'),
            ),
            expectedValue: `${invoice.invoiceNumber} on ${dateOnly(invoice.invoiceDate)} for ${moneyString(decimal(invoice.totalAmount, 'invoice total'))} ${currencyCode}`,
            actualValue: `${candidate.invoiceNumber} on ${dateOnly(candidate.invoiceDate)} for ${moneyString(decimal(candidate.totalAmount, 'duplicate candidate total'))} ${currencyCode}`,
          },
        }),
      );
    }

    if (!purchaseOrder) {
      findings.push(
        createFinding({
          key: 'missing-purchase-order',
          code: 'MISSING_PURCHASE_ORDER',
          category: 'PENDING_REVIEW',
          type: 'MISSING_PURCHASE_ORDER',
          severity: 'HIGH',
          description: 'The invoice does not reference a purchase order.',
          amountDifference: null,
          currencyCode: null,
          details: {
            expectedValue: 'A linked purchase order',
            actualValue: 'No purchase order reference',
          },
        }),
      );
    } else {
      if (purchaseOrder.vendorId !== invoice.vendorId) {
        findings.push(
          createFinding({
            key: 'vendor-mismatch',
            code: 'VENDOR_MISMATCH',
            category: 'MISMATCH',
            type: 'OTHER',
            severity: 'HIGH',
            description: 'The purchase order belongs to a different vendor.',
            amountDifference: null,
            currencyCode: null,
            details: {
              reasonCode: 'VENDOR_MISMATCH',
              expectedVendorId: purchaseOrder.vendorId,
              actualVendorId: invoice.vendorId,
            },
          }),
        );
      }

      const purchaseOrderCurrency = purchaseOrder.currencyCode
        .trim()
        .toUpperCase();
      const currencyMatches = purchaseOrderCurrency === currencyCode;
      if (!currencyMatches) {
        findings.push(
          createFinding({
            key: 'currency-mismatch',
            code: 'CURRENCY_MISMATCH',
            category: 'MISMATCH',
            type: 'OTHER',
            severity: 'HIGH',
            description:
              'The invoice and purchase order use different currencies.',
            amountDifference: null,
            currencyCode: null,
            details: {
              reasonCode: 'CURRENCY_MISMATCH',
              expectedCurrency: purchaseOrderCurrency,
              actualCurrency: currencyCode,
            },
          }),
        );
      }

      const purchaseOrderItems = new Map(
        purchaseOrder.items.map((item) => [item.id, item]),
      );
      const matchedItems = new Map<string, InvoiceLineForMatching[]>();

      for (const invoiceItem of invoice.items) {
        const identification = this.identifyPurchaseOrderItem(
          invoiceItem,
          purchaseOrder.items,
        );
        const purchaseOrderItem = identification.item;
        identifications.set(invoiceItem.id, {
          itemId: purchaseOrderItem?.id ?? null,
          method: identification.method,
        });
        if (!purchaseOrderItem) {
          findings.push(
            createFinding({
              key: `unmatched-invoice-item:${invoiceItem.id}`,
              code: 'UNMATCHED_INVOICE_ITEM',
              category: 'PENDING_REVIEW',
              type: 'OTHER',
              severity: 'MEDIUM',
              description: `Invoice line ${invoiceItem.lineNumber} could not be matched to one purchase-order line.`,
              amountDifference: null,
              currencyCode: null,
              details: {
                invoiceItemId: invoiceItem.id,
                invoiceLineNumber: String(invoiceItem.lineNumber),
                purchaseOrderItemId: invoiceItem.purchaseOrderItemId ?? '',
                identificationMethod: 'UNIDENTIFIED',
                description: invoiceItem.description,
              },
            }),
          );
          continue;
        }

        const relatedInvoiceItems =
          matchedItems.get(purchaseOrderItem.id) ?? [];
        relatedInvoiceItems.push(invoiceItem);
        matchedItems.set(purchaseOrderItem.id, relatedInvoiceItems);

        if (currencyMatches) {
          const quantity = decimal(
            invoiceItem.quantity,
            'invoice item quantity',
          );
          const expectedAmount = roundMoney(
            quantity.times(
              decimal(purchaseOrderItem.unitPrice, 'purchase-order unit price'),
            ),
          );
          const invoicedAmount = roundMoney(
            quantity.times(
              decimal(invoiceItem.unitPrice, 'invoice unit price'),
            ),
          );
          const difference = invoicedAmount.minus(expectedAmount).abs();
          const amountTolerance = roundMoney(
            quantity.times(
              this.priceTolerance(
                decimal(
                  purchaseOrderItem.unitPrice,
                  'purchase-order unit price',
                ),
                policy,
              ),
            ),
          );

          if (difference.gt(amountTolerance)) {
            const percentageDifference = expectedAmount.isZero()
              ? 'unavailable'
              : difference
                  .div(expectedAmount.abs())
                  .times(100)
                  .toDecimalPlaces(MONEY_SCALE, ExactDecimal.ROUND_HALF_UP)
                  .toFixed(MONEY_SCALE);
            findings.push(
              createFinding({
                key: `price-mismatch:${invoiceItem.id}`,
                code: 'PRICE_MISMATCH',
                category: 'MISMATCH',
                type: 'PRICE_MISMATCH',
                severity: 'MEDIUM',
                description: `Invoice line ${invoiceItem.lineNumber} has a different unit price from the purchase order.`,
                amountDifference: difference,
                currencyCode,
                details: {
                  invoiceItemId: invoiceItem.id,
                  purchaseOrderItemId: purchaseOrderItem.id,
                  expectedUnitPrice: moneyString(
                    decimal(
                      purchaseOrderItem.unitPrice,
                      'purchase-order unit price',
                    ),
                  ),
                  actualUnitPrice: moneyString(
                    decimal(invoiceItem.unitPrice, 'invoice unit price'),
                  ),
                  expectedAmount: moneyString(expectedAmount),
                  invoicedAmount: moneyString(invoicedAmount),
                  absoluteDifference: moneyString(difference),
                  percentageDifference,
                },
              }),
            );
          }

          if (
            invoice.taxResolutionStatus !== 'NEEDS_REVIEW' &&
            purchaseOrderItem.taxRate != null
          ) {
            const expectedTax = roundMoney(
              invoicedAmount
                .times(decimal(purchaseOrderItem.taxRate, 'order tax rate'))
                .div(100),
            );
            const invoicedTax = roundMoney(
              decimal(invoiceItem.taxAmount, 'invoice item tax amount'),
            );
            const taxDifference = invoicedTax.minus(expectedTax).abs();
            if (taxDifference.gt(decimal(policy.taxAbsolute, 'tax tolerance'))) {
              findings.push(
                createFinding({
                  key: `line-tax-mismatch:${invoiceItem.id}`,
                  code: 'LINE_TAX_MISMATCH',
                  category: 'MISMATCH',
                  type: 'TAX_MISMATCH',
                  severity: 'MEDIUM',
                  description: `Invoice line ${invoiceItem.lineNumber} tax differs from the tax rate stated by the purchase order.`,
                  amountDifference: taxDifference,
                  currencyCode,
                  details: {
                    invoiceItemId: invoiceItem.id,
                    purchaseOrderItemId: purchaseOrderItem.id,
                    purchaseOrderTaxRate: String(purchaseOrderItem.taxRate),
                    expectedValue: moneyString(expectedTax),
                    actualValue: moneyString(invoicedTax),
                    absoluteDifference: moneyString(taxDifference),
                  },
                }),
              );
            }
          }
        }
      }

      for (const receipt of input.goodsReceipts) {
        if (receipt.vendorId !== purchaseOrder.vendorId) {
          findings.push(
            createFinding({
              key: `receipt-vendor-mismatch:${receipt.id}`,
              code: 'GOODS_RECEIPT_VENDOR_MISMATCH',
              category: 'MISMATCH',
              type: 'OTHER',
              severity: 'HIGH',
              description: `Goods receipt ${receipt.id} belongs to a different vendor from the purchase order.`,
              amountDifference: null,
              currencyCode: null,
              details: {
                reasonCode: 'VENDOR_MISMATCH',
                goodsReceiptId: receipt.id,
                expectedVendorId: purchaseOrder.vendorId,
                actualVendorId: receipt.vendorId,
              },
            }),
          );
        }
      }

      const receivedQuantities = receivedByItem;
      for (const receipt of input.goodsReceipts) {
        for (const receiptItem of receipt.items) {
          if (!purchaseOrderItems.has(receiptItem.purchaseOrderItemId)) {
            findings.push(
              createFinding({
                key: `unmatched-receipt-item:${receipt.id}:${receiptItem.purchaseOrderItemId}`,
                code: 'UNMATCHED_GOODS_RECEIPT_ITEM',
                category: 'PENDING_REVIEW',
                type: 'OTHER',
                severity: 'MEDIUM',
                description: `Goods receipt ${receipt.id} contains a line not linked to this purchase order.`,
                amountDifference: null,
                currencyCode: null,
                details: {
                  goodsReceiptId: receipt.id,
                  purchaseOrderItemId: receiptItem.purchaseOrderItemId,
                },
              }),
            );
            continue;
          }
          const previousQuantity =
            receivedQuantities.get(receiptItem.purchaseOrderItemId) ??
            new ExactDecimal(0);
          receivedQuantities.set(
            receiptItem.purchaseOrderItemId,
            previousQuantity.plus(
              decimal(receiptItem.quantityReceived, 'received quantity'),
            ),
          );
          const rejectedQuantity = decimal(
            receiptItem.quantityRejected ?? '0',
            'rejected quantity',
          );
          rejectedByItem.set(
            receiptItem.purchaseOrderItemId,
            (
              rejectedByItem.get(receiptItem.purchaseOrderItemId) ??
              new ExactDecimal(0)
            ).plus(rejectedQuantity),
          );
          const itemReceipts =
            receiptsByItem.get(receiptItem.purchaseOrderItemId) ?? [];
          itemReceipts.push({
            id: receipt.id,
            receiptNumber: receipt.receiptNumber ?? null,
            quantityReceived: quantityString(
              decimal(receiptItem.quantityReceived, 'received quantity'),
            ),
            quantityRejected: quantityString(rejectedQuantity),
          });
          receiptsByItem.set(receiptItem.purchaseOrderItemId, itemReceipts);
        }
      }

      for (const purchaseOrderItem of purchaseOrder.items) {
        const receivedQuantity =
          receivedQuantities.get(purchaseOrderItem.id) ?? new ExactDecimal(0);
        const orderQuantity = decimal(
          purchaseOrderItem.quantity,
          'purchase-order quantity',
        );
        if (receivedQuantity.gt(0) && receivedQuantity.lt(orderQuantity)) {
          observations.push({
            code: 'PARTIAL_RECEIPT',
            description: `Purchase-order line ${purchaseOrderItem.lineNumber} has been partially received.`,
            details: {
              purchaseOrderItemId: purchaseOrderItem.id,
              orderedQuantity: quantityString(orderQuantity),
              receivedQuantity: quantityString(receivedQuantity),
            },
          });
        }
      }

      if (input.goodsReceipts.length === 0) {
        findings.push(
          createFinding({
            key: `missing-goods-receipt:${purchaseOrder.id}`,
            code: 'MISSING_GOODS_RECEIPT',
            category: 'PENDING_REVIEW',
            type: 'MISSING_GOODS_RECEIPT',
            severity: 'HIGH',
            description:
              'No received goods receipt is available for this purchase order.',
            amountDifference: null,
            currencyCode: null,
            details: {
              purchaseOrderId: purchaseOrder.id,
              expectedValue: 'At least one received goods receipt',
              actualValue: 'No received goods receipts',
            },
          }),
        );
      }

      for (const [purchaseOrderItemId, invoiceItems] of matchedItems) {
        const purchaseOrderItem = purchaseOrderItems.get(purchaseOrderItemId);
        if (!purchaseOrderItem) {
          continue;
        }
        const receivedQuantity =
          receivedQuantities.get(purchaseOrderItemId) ?? new ExactDecimal(0);
        const invoiceQuantity = invoiceItems.reduce(
          (total, invoiceItem) =>
            total.plus(decimal(invoiceItem.quantity, 'invoice item quantity')),
          new ExactDecimal(0),
        );
        const orderQuantity = decimal(
          purchaseOrderItem.quantity,
          'purchase-order quantity',
        );
        // Quantity already consumed by earlier invoices of the same order, so
        // two invoices that are fine alone cannot jointly exceed the limits.
        const previousQuantity =
          invoicedBeforeByItem.get(purchaseOrderItemId) ?? new ExactDecimal(0);
        const cumulativeQuantity = previousQuantity.plus(invoiceQuantity);
        const exceedsOrder = cumulativeQuantity.gt(
          orderQuantity.plus(this.quantityTolerance(orderQuantity, policy)),
        );
        const hasGoodsReceipts = input.goodsReceipts.length > 0;
        const exceedsReceived =
          hasGoodsReceipts &&
          receivedQuantity.gt(0) &&
          cumulativeQuantity.gt(
            receivedQuantity.plus(
              this.quantityTolerance(receivedQuantity, policy),
            ),
          );

        if (exceedsOrder || exceedsReceived) {
          const comparisonQuantity = exceedsOrder
            ? orderQuantity
            : receivedQuantity;
          const rawExcess = cumulativeQuantity.minus(comparisonQuantity);
          const quantityDifference = rawExcess.lt(invoiceQuantity)
            ? rawExcess
            : invoiceQuantity;
          const amountDifference = roundMoney(
            quantityDifference
              .abs()
              .times(
                decimal(
                  purchaseOrderItem.unitPrice,
                  'purchase-order unit price',
                ),
              ),
          );
          findings.push(
            createFinding({
              key: `quantity-overbilling:${purchaseOrderItemId}`,
              code: exceedsOrder
                ? 'INVOICED_QUANTITY_EXCEEDS_ORDER'
                : 'INVOICED_QUANTITY_EXCEEDS_RECEIVED',
              category: 'MISMATCH',
              type: 'QUANTITY_MISMATCH',
              severity: 'HIGH',
              description: exceedsOrder
                ? `Invoiced quantity exceeds the ordered quantity on line ${purchaseOrderItem.lineNumber}.`
                : `Invoiced quantity exceeds the quantity received on line ${purchaseOrderItem.lineNumber}.`,
              amountDifference,
              currencyCode: purchaseOrderCurrency,
              details: {
                purchaseOrderItemId,
                purchaseOrderQuantity: quantityString(orderQuantity),
                receivedQuantity: quantityString(receivedQuantity),
                invoicedQuantity: quantityString(invoiceQuantity),
                previouslyInvoicedQuantity: quantityString(previousQuantity),
                cumulativeInvoicedQuantity: quantityString(cumulativeQuantity),
                overageQuantity: quantityString(quantityDifference.abs()),
                expectedAmount: moneyString(
                  roundMoney(
                    comparisonQuantity.times(
                      decimal(
                        purchaseOrderItem.unitPrice,
                        'purchase-order unit price',
                      ),
                    ),
                  ),
                ),
                invoicedAmount: moneyString(
                  roundMoney(
                    invoiceQuantity.times(
                      decimal(
                        purchaseOrderItem.unitPrice,
                        'purchase-order unit price',
                      ),
                    ),
                  ),
                ),
              },
            }),
          );
        } else if (!hasGoodsReceipts) {
          continue;
        } else if (receivedQuantity.isZero()) {
          findings.push(
            createFinding({
              key: `missing-goods-receipt-item:${purchaseOrderItemId}`,
              code: 'MISSING_GOODS_RECEIPT_ITEM',
              category: 'PENDING_REVIEW',
              type: 'MISSING_GOODS_RECEIPT',
              severity: 'HIGH',
              description: `No received quantity is recorded for purchase-order line ${purchaseOrderItem.lineNumber}.`,
              amountDifference: null,
              currencyCode: null,
              details: {
                purchaseOrderItemId,
                expectedValue: 'A received quantity',
                actualValue: '0.0000',
              },
            }),
          );
        } else if (cumulativeQuantity.lt(receivedQuantity)) {
          const quantityDifference = receivedQuantity.minus(cumulativeQuantity);
          const amountDifference = roundMoney(
            quantityDifference.times(
              decimal(purchaseOrderItem.unitPrice, 'purchase-order unit price'),
            ),
          );
          findings.push(
            createFinding({
              key: `quantity-underbilling:${purchaseOrderItemId}`,
              code: 'INVOICED_QUANTITY_BELOW_RECEIVED',
              category: 'PENDING_REVIEW',
              type: 'QUANTITY_MISMATCH',
              severity: 'LOW',
              description: `Invoiced quantity is lower than the quantity received on line ${purchaseOrderItem.lineNumber}; partial invoicing may be intentional.`,
              amountDifference,
              currencyCode,
              details: {
                purchaseOrderItemId,
                receivedQuantity: quantityString(receivedQuantity),
                invoicedQuantity: quantityString(invoiceQuantity),
                cumulativeInvoicedQuantity: quantityString(cumulativeQuantity),
                quantityDifference: quantityString(quantityDifference),
              },
            }),
          );
        }
      }
    }

    this.checkInvoiceTotals(invoice, findings, currencyCode, policy);

    if (invoice.taxResolutionStatus === 'NEEDS_REVIEW') {
      findings.push(
        createFinding({
          key: 'tax-resolution-pending',
          code: 'TAX_RESOLUTION_PENDING',
          category: 'PENDING_REVIEW',
          type: 'TAX_MISMATCH',
          severity: 'MEDIUM',
          description:
            'The invoice tax could not be assigned to its lines with confidence; tax comparisons are on hold until it is resolved.',
          amountDifference: null,
          currencyCode: null,
          details: {
            expectedValue: 'Tax resolved per invoice line',
            actualValue: 'Tax unresolved',
            headerTax: moneyString(
              decimal(invoice.taxAmount, 'invoice tax amount'),
            ),
          },
        }),
      );
    }

    const outcome = outcomeFromFindings(findings);
    return {
      outcome,
      matchStatus: matchStatusFrom(outcome, observations),
      engineVersion: ENGINE_VERSION,
      findings,
      observations,
      lines: this.buildLineEvidence({
        input,
        currencyCode,
        findings,
        identifications,
        receivedByItem,
        rejectedByItem,
        receiptsByItem,
        invoicedBeforeByItem,
      }),
    };
  }

  private priceTolerance(
    purchaseOrderUnitPrice: DecimalValue,
    policy: TolerancePolicyForMatching,
  ): DecimalValue {
    const absolute = decimal(policy.priceAbsolute, 'price tolerance');
    const relative = purchaseOrderUnitPrice
      .times(decimal(policy.pricePercent, 'price tolerance percent'))
      .div(100);
    return absolute.gt(relative) ? absolute : relative;
  }

  private quantityTolerance(
    base: DecimalValue,
    policy: TolerancePolicyForMatching,
  ): DecimalValue {
    const absolute = decimal(policy.quantityAbsolute, 'quantity tolerance');
    const relative = base
      .times(decimal(policy.quantityPercent, 'quantity tolerance percent'))
      .div(100);
    return absolute.gt(relative) ? absolute : relative;
  }

  /** Quantities consumed per order line by invoices that precede this one. */
  private previousInvoicedQuantities(
    input: MatchingInput,
  ): Map<string, DecimalValue> {
    const result = new Map<string, DecimalValue>();
    if (!input.purchaseOrder || !input.otherInvoices) {
      return result;
    }
    const currentKey = allocationKey(input.invoice);
    for (const other of input.otherInvoices) {
      if (other.id === input.invoice.id || allocationKey(other) >= currentKey) {
        continue;
      }
      for (const line of other.items) {
        const { item } = this.identifyPurchaseOrderItem(
          line,
          input.purchaseOrder.items,
        );
        if (item) {
          result.set(
            item.id,
            (result.get(item.id) ?? new ExactDecimal(0)).plus(
              decimal(line.quantity, 'other invoice quantity'),
            ),
          );
        }
      }
    }
    return result;
  }

  private buildLineEvidence(context: {
    input: MatchingInput;
    currencyCode: string;
    findings: MatchingFinding[];
    identifications: Map<
      string,
      { itemId: string | null; method: IdentificationMethod }
    >;
    receivedByItem: Map<string, DecimalValue>;
    rejectedByItem: Map<string, DecimalValue>;
    receiptsByItem: Map<string, LineEvidence['goodsReceipts']>;
    invoicedBeforeByItem: Map<string, DecimalValue>;
  }): LineEvidence[] {
    const { input, currencyCode, findings } = context;
    const orderItems = new Map(
      (input.purchaseOrder?.items ?? []).map((item) => [item.id, item]),
    );
    const invoicedThisByItem = new Map<string, DecimalValue>();
    for (const item of input.invoice.items) {
      const itemId = context.identifications.get(item.id)?.itemId;
      if (itemId) {
        invoicedThisByItem.set(
          itemId,
          (invoicedThisByItem.get(itemId) ?? new ExactDecimal(0)).plus(
            decimal(item.quantity, 'invoice item quantity'),
          ),
        );
      }
    }
    const categoryRank = { MISMATCH: 2, DUPLICATE: 2, PENDING_REVIEW: 1 };

    return input.invoice.items.map((item): LineEvidence => {
      const identification = context.identifications.get(item.id) ?? {
        itemId: null,
        method: 'UNIDENTIFIED' as IdentificationMethod,
      };
      const orderItem = identification.itemId
        ? orderItems.get(identification.itemId)
        : undefined;
      const quantity = decimal(item.quantity, 'invoice item quantity');
      const unitPrice = decimal(item.unitPrice, 'invoice unit price');
      const invoicedNet = roundMoney(quantity.times(unitPrice));
      const attached = findings.filter(
        (finding) =>
          finding.details.invoiceItemId === item.id ||
          (orderItem !== undefined &&
            finding.details.purchaseOrderItemId === orderItem.id),
      );
      const worst = attached.reduce(
        (rank, finding) =>
          Math.max(
            rank,
            categoryRank[finding.category as keyof typeof categoryRank] ?? 0,
          ),
        0,
      );
      const received = orderItem
        ? (context.receivedByItem.get(orderItem.id) ?? new ExactDecimal(0))
        : null;
      const previous = orderItem
        ? (context.invoicedBeforeByItem.get(orderItem.id) ??
          new ExactDecimal(0))
        : null;
      const cumulative =
        orderItem && previous
          ? previous.plus(invoicedThisByItem.get(orderItem.id)!)
          : null;
      const expectedTax =
        orderItem && orderItem.taxRate != null
          ? roundMoney(
              invoicedNet.times(decimal(orderItem.taxRate, 'order tax rate')).div(100),
            )
          : null;
      const outstanding =
        received && cumulative && received.gt(cumulative)
          ? received.minus(cumulative)
          : received
            ? new ExactDecimal(0)
            : null;
      return {
        lineNumber: item.lineNumber,
        invoiceItemId: item.id,
        purchaseOrderItemId: orderItem?.id ?? null,
        identificationMethod: identification.method,
        lineStatus: !orderItem
          ? 'UNIDENTIFIED'
          : worst >= 2
            ? 'DISCREPANCY'
            : worst === 1
              ? 'NEEDS_REVIEW'
              : 'MATCHED',
        productCode: item.productCode ?? null,
        description: item.description,
        quantity: {
          ordered: orderItem
            ? quantityString(decimal(orderItem.quantity, 'ordered quantity'))
            : null,
          received: received ? quantityString(received) : null,
          rejected: orderItem
            ? quantityString(
                context.rejectedByItem.get(orderItem.id) ?? new ExactDecimal(0),
              )
            : null,
          previouslyInvoiced: previous ? quantityString(previous) : null,
          invoiced: quantityString(quantity),
          cumulativeInvoiced: cumulative ? quantityString(cumulative) : null,
          outstandingToInvoice: outstanding
            ? quantityString(outstanding)
            : null,
        },
        unitPrice: {
          purchaseOrder: orderItem
            ? moneyString(decimal(orderItem.unitPrice, 'order unit price'))
            : null,
          invoice: moneyString(unitPrice),
          difference: orderItem
            ? moneyString(
                unitPrice.minus(decimal(orderItem.unitPrice, 'order unit price')),
              )
            : null,
        },
        tax: {
          purchaseOrderRate:
            orderItem?.taxRate == null ? null : String(orderItem.taxRate),
          expected: expectedTax ? moneyString(expectedTax) : null,
          invoiced: moneyString(decimal(item.taxAmount, 'invoice item tax amount')),
        },
        amounts: {
          expectedNet: orderItem
            ? moneyString(
                roundMoney(
                  quantity.times(decimal(orderItem.unitPrice, 'order unit price')),
                ),
              )
            : null,
          invoicedNet: moneyString(invoicedNet),
          lineTotal: moneyString(decimal(item.lineTotal, 'invoice item line total')),
          currencyCode,
        },
        goodsReceipts: orderItem
          ? (context.receiptsByItem.get(orderItem.id) ?? [])
          : [],
        findingKeys: attached.map((finding) => finding.key),
      };
    });
  }

  /**
   * Identification cascade: explicit order-line link, then product code, then
   * a unique normalised description. Anything ambiguous stays UNIDENTIFIED;
   * the engine never guesses between several candidates.
   */
  private identifyPurchaseOrderItem(
    invoiceItem: InvoiceLineForMatching,
    purchaseOrderItems: PurchaseOrderLineForMatching[],
  ): {
    item: PurchaseOrderLineForMatching | null;
    method: IdentificationMethod;
  } {
    if (invoiceItem.purchaseOrderItemId) {
      const explicit =
        purchaseOrderItems.find(
          (item) => item.id === invoiceItem.purchaseOrderItemId,
        ) ?? null;
      return {
        item: explicit,
        method: explicit ? 'EXPLICIT' : 'UNIDENTIFIED',
      };
    }

    const code = normalizedProductCode(invoiceItem.productCode);
    if (code.length > 0) {
      const byCode = purchaseOrderItems.filter(
        (item) => normalizedProductCode(item.productCode) === code,
      );
      if (byCode.length === 1) {
        return { item: byCode[0], method: 'PRODUCT_CODE' };
      }
    }

    const description = normalizedDescription(invoiceItem.description);
    if (description.length === 0) {
      return { item: null, method: 'UNIDENTIFIED' };
    }
    const matches = purchaseOrderItems.filter(
      (item) => normalizedDescription(item.description) === description,
    );
    return matches.length === 1
      ? { item: matches[0], method: 'DESCRIPTION' }
      : { item: null, method: 'UNIDENTIFIED' };
  }

  private checkInvoiceTotals(
    invoice: InvoiceForMatching,
    findings: MatchingFinding[],
    currencyCode: string,
    policy: TolerancePolicyForMatching,
  ): void {
    // While the tax split is unresolved the line-based tax and total checks
    // would only produce false positives; TAX_RESOLUTION_PENDING reports it.
    const taxPending = invoice.taxResolutionStatus === 'NEEDS_REVIEW';
    const taxTolerance = decimal(policy.taxAbsolute, 'tax tolerance');
    const totalTolerance = decimal(policy.totalAbsolute, 'total tolerance');
    const lineSubtotal = invoice.items.reduce(
      (total, item) =>
        total.plus(
          roundMoney(
            decimal(item.quantity, 'invoice item quantity').times(
              decimal(item.unitPrice, 'invoice unit price'),
            ),
          ),
        ),
      new ExactDecimal(0),
    );
    const lineTax = invoice.items.reduce(
      (total, item) =>
        total.plus(
          roundMoney(decimal(item.taxAmount, 'invoice item tax amount')),
        ),
      new ExactDecimal(0),
    );
    const lineTotal = invoice.items.reduce(
      (total, item) =>
        total.plus(
          roundMoney(decimal(item.lineTotal, 'invoice item line total')),
        ),
      new ExactDecimal(0),
    );
    const invoiceSubtotal = roundMoney(
      decimal(invoice.subtotal, 'invoice subtotal'),
    );
    const invoiceTax = roundMoney(
      decimal(invoice.taxAmount, 'invoice tax amount'),
    );
    const invoiceTotal = roundMoney(
      decimal(invoice.totalAmount, 'invoice total'),
    );

    for (const item of invoice.items) {
      const calculatedLineTotal = roundMoney(
        decimal(item.quantity, 'invoice item quantity')
          .times(decimal(item.unitPrice, 'invoice unit price'))
          .plus(decimal(item.taxAmount, 'invoice item tax amount')),
      );
      const recordedLineTotal = roundMoney(
        decimal(item.lineTotal, 'invoice item line total'),
      );
      const lineTotalDifference = calculatedLineTotal
        .minus(recordedLineTotal)
        .abs();
      if (lineTotalDifference.gt(taxTolerance)) {
        const difference = lineTotalDifference;
        findings.push(
          createFinding({
            key: `invoice-line-total:${item.id}`,
            code: 'INVOICE_LINE_TOTAL_MISMATCH',
            category: 'MISMATCH',
            type: 'TAX_MISMATCH',
            severity: 'MEDIUM',
            description: `Invoice line ${item.lineNumber} total does not equal quantity times unit price plus tax.`,
            amountDifference: difference,
            currencyCode,
            details: {
              invoiceItemId: item.id,
              expectedValue: moneyString(calculatedLineTotal),
              actualValue: moneyString(recordedLineTotal),
              absoluteDifference: moneyString(difference),
            },
          }),
        );
      }
    }

    if (invoiceSubtotal.minus(roundMoney(lineSubtotal)).abs().gt(totalTolerance)) {
      const difference = invoiceSubtotal.minus(lineSubtotal).abs();
      findings.push(
        createFinding({
          key: 'invoice-subtotal-mismatch',
          code: 'INVOICE_SUBTOTAL_MISMATCH',
          category: 'MISMATCH',
          type: 'OTHER',
          severity: 'MEDIUM',
          description:
            'Invoice subtotal does not equal the sum of its item net amounts.',
          amountDifference: difference,
          currencyCode,
          details: {
            expectedValue: moneyString(lineSubtotal),
            actualValue: moneyString(invoiceSubtotal),
            absoluteDifference: moneyString(difference),
          },
        }),
      );
    }

    if (
      !taxPending &&
      invoiceTax.minus(roundMoney(lineTax)).abs().gt(taxTolerance)
    ) {
      const difference = invoiceTax.minus(lineTax).abs();
      findings.push(
        createFinding({
          key: 'invoice-tax-mismatch',
          code: 'INVOICE_TAX_MISMATCH',
          category: 'MISMATCH',
          type: 'TAX_MISMATCH',
          severity: 'MEDIUM',
          description:
            'Invoice tax does not equal the sum of its item tax amounts.',
          amountDifference: difference,
          currencyCode,
          details: {
            expectedValue: moneyString(lineTax),
            actualValue: moneyString(invoiceTax),
            absoluteDifference: moneyString(difference),
          },
        }),
      );
    }

    const expectedInvoiceTotal = roundMoney(invoiceSubtotal.plus(invoiceTax));
    const differenceFromSubtotalAndTax = invoiceTotal
      .minus(expectedInvoiceTotal)
      .abs();
    const differenceFromLineTotals = taxPending
      ? new ExactDecimal(0)
      : invoiceTotal.minus(lineTotal).abs();
    if (
      differenceFromSubtotalAndTax.gt(totalTolerance) ||
      differenceFromLineTotals.gt(totalTolerance)
    ) {
      const difference = differenceFromSubtotalAndTax.gte(
        differenceFromLineTotals,
      )
        ? differenceFromSubtotalAndTax
        : differenceFromLineTotals;
      findings.push(
        createFinding({
          key: 'invoice-total-mismatch',
          code: 'INVOICE_TOTAL_MISMATCH',
          category: 'MISMATCH',
          type: 'OTHER',
          severity: 'HIGH',
          description:
            'Invoice total is inconsistent with its subtotal, tax, or line totals.',
          amountDifference: difference,
          currencyCode,
          details: {
            expectedValue: moneyString(
              differenceFromSubtotalAndTax.gte(differenceFromLineTotals)
                ? expectedInvoiceTotal
                : lineTotal,
            ),
            actualValue: moneyString(invoiceTotal),
            itemLineTotal: moneyString(lineTotal),
            absoluteDifference: moneyString(difference),
          },
        }),
      );
    }
  }
}
