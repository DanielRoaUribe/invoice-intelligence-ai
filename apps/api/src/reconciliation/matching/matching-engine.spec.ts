import {
  MatchingEngine,
  type DuplicateInvoiceCandidate,
  type GoodsReceiptForMatching,
  type InvoiceForMatching,
  type MatchingInput,
  type PurchaseOrderForMatching,
} from './matching-engine.js';

const engine = new MatchingEngine();

function createInvoice(
  overrides: Partial<InvoiceForMatching> = {},
): InvoiceForMatching {
  return {
    id: 'invoice-1',
    vendorId: 'vendor-1',
    purchaseOrderId: 'order-1',
    invoiceNumber: 'FAC-1001',
    invoiceDate: '2026-03-10T00:00:00.000Z',
    currencyCode: 'COP',
    subtotal: '2000.0000',
    taxAmount: '0.0000',
    totalAmount: '2000.0000',
    items: [
      {
        id: 'invoice-item-1',
        lineNumber: 1,
        description: 'Office paper',
        purchaseOrderItemId: 'order-item-1',
        quantity: '2.0000',
        unitPrice: '1000.0000',
        taxAmount: '0.0000',
        lineTotal: '2000.0000',
      },
    ],
    ...overrides,
  };
}

function createPurchaseOrder(
  overrides: Partial<PurchaseOrderForMatching> = {},
): PurchaseOrderForMatching {
  return {
    id: 'order-1',
    vendorId: 'vendor-1',
    currencyCode: 'COP',
    items: [
      {
        id: 'order-item-1',
        lineNumber: 1,
        description: 'Office paper',
        quantity: '2.0000',
        unitPrice: '1000.0000',
      },
    ],
    ...overrides,
  };
}

function createReceipt(
  quantities: string[],
  overrides: Partial<GoodsReceiptForMatching> = {},
): GoodsReceiptForMatching[] {
  return quantities.map((quantity, index) => ({
    id: `receipt-${index + 1}`,
    vendorId: 'vendor-1',
    items: [
      { purchaseOrderItemId: 'order-item-1', quantityReceived: quantity },
    ],
    ...overrides,
  }));
}

function match(overrides: Partial<MatchingInput> = {}) {
  return engine.match({
    invoice: createInvoice(),
    purchaseOrder: createPurchaseOrder(),
    goodsReceipts: createReceipt(['2.0000']),
    duplicateCandidates: [],
    ...overrides,
  });
}

describe('MatchingEngine', () => {
  it('returns MATCHED when invoice, order, and received quantity agree', () => {
    expect(match().outcome).toBe('MATCHED');
    expect(match().findings).toHaveLength(0);
  });

  it('detects price mismatches using exact decimal amounts and percentage', () => {
    const invoice = createInvoice({
      subtotal: '2400.0000',
      totalAmount: '2400.0000',
      items: [
        {
          ...createInvoice().items[0],
          unitPrice: '1200.0000',
          lineTotal: '2400.0000',
        },
      ],
    });
    const result = match({ invoice });
    const finding = result.findings.find(
      (item) => item.code === 'PRICE_MISMATCH',
    );

    expect(result.outcome).toBe('MISMATCH');
    expect(finding).toMatchObject({
      amountDifference: '400.0000',
      currencyCode: 'COP',
      details: {
        expectedAmount: '2000.0000',
        invoicedAmount: '2400.0000',
        percentageDifference: '20.0000',
      },
    });
  });

  it('detects invoice totals inconsistent with subtotal and tax', () => {
    const invoice = createInvoice({ totalAmount: '2100.0000' });
    const result = match({ invoice });

    expect(result.outcome).toBe('MISMATCH');
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: 'INVOICE_TOTAL_MISMATCH',
        amountDifference: '100.0000',
        details: expect.objectContaining({
          expectedValue: '2000.0000',
          actualValue: '2100.0000',
        }),
      }),
    );
  });

  it('flags invoiced quantity greater than the quantity received', () => {
    const invoice = createInvoice({
      subtotal: '3000.0000',
      totalAmount: '3000.0000',
      items: [
        {
          ...createInvoice().items[0],
          quantity: '3.0000',
          lineTotal: '3000.0000',
        },
      ],
    });
    const purchaseOrder = createPurchaseOrder({
      items: [
        {
          ...createPurchaseOrder().items[0],
          quantity: '5.0000',
        },
      ],
    });
    const result = match({
      invoice,
      purchaseOrder,
      goodsReceipts: createReceipt(['2.0000']),
    });

    expect(result.outcome).toBe('MISMATCH');
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: 'INVOICED_QUANTITY_EXCEEDS_RECEIVED',
        amountDifference: '1000.0000',
      }),
    );
  });

  it('detects quantity above the order even when no receipt is available', () => {
    const invoice = createInvoice({
      subtotal: '3000.0000',
      totalAmount: '3000.0000',
      items: [
        {
          ...createInvoice().items[0],
          quantity: '3.0000',
          lineTotal: '3000.0000',
        },
      ],
    });
    const result = match({ invoice, goodsReceipts: [] });

    expect(result.outcome).toBe('MISMATCH');
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: 'INVOICED_QUANTITY_EXCEEDS_ORDER',
        amountDifference: '1000.0000',
      }),
    );
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'MISSING_GOODS_RECEIPT' }),
    );
  });

  it('marks invoice quantity below received quantity for review', () => {
    const invoice = createInvoice({
      subtotal: '1000.0000',
      totalAmount: '1000.0000',
      items: [
        {
          ...createInvoice().items[0],
          quantity: '1.0000',
          lineTotal: '1000.0000',
        },
      ],
    });
    const result = match({ invoice, goodsReceipts: createReceipt(['2.0000']) });

    expect(result.outcome).toBe('PENDING_REVIEW');
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'INVOICED_QUANTITY_BELOW_RECEIVED' }),
    );
  });

  it('allows invoicing the quantity actually received in a partial delivery', () => {
    const invoice = createInvoice({
      subtotal: '4000.0000',
      totalAmount: '4000.0000',
      items: [
        {
          ...createInvoice().items[0],
          quantity: '4.0000',
          lineTotal: '4000.0000',
        },
      ],
    });
    const purchaseOrder = createPurchaseOrder({
      items: [
        {
          ...createPurchaseOrder().items[0],
          quantity: '10.0000',
        },
      ],
    });
    const result = match({
      invoice,
      purchaseOrder,
      goodsReceipts: createReceipt(['4.0000']),
    });

    expect(result.outcome).toBe('MATCHED');
    expect(result.observations).toContainEqual(
      expect.objectContaining({ code: 'PARTIAL_RECEIPT' }),
    );
  });

  it('aggregates quantities from multiple goods receipts', () => {
    const invoice = createInvoice({
      subtotal: '5000.0000',
      totalAmount: '5000.0000',
      items: [
        {
          ...createInvoice().items[0],
          quantity: '5.0000',
          lineTotal: '5000.0000',
        },
      ],
    });
    const purchaseOrder = createPurchaseOrder({
      items: [
        {
          ...createPurchaseOrder().items[0],
          quantity: '10.0000',
        },
      ],
    });
    const result = match({
      invoice,
      purchaseOrder,
      goodsReceipts: createReceipt(['2.0000', '3.0000']),
    });

    expect(result.outcome).toBe('MATCHED');
    expect(result.observations).toContainEqual(
      expect.objectContaining({ code: 'PARTIAL_RECEIPT' }),
    );
  });

  it('detects normalized duplicate invoice numbers for the same vendor', () => {
    const duplicate: DuplicateInvoiceCandidate = {
      id: 'invoice-previous',
      vendorId: 'vendor-1',
      invoiceNumber: 'fac 1001',
      invoiceDate: '2026-03-10T00:00:00.000Z',
      currencyCode: 'COP',
      totalAmount: '2000.0000',
    };
    const result = match({ duplicateCandidates: [duplicate] });

    expect(result.outcome).toBe('DUPLICATE');
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'DUPLICATE_INVOICE' }),
    );
  });

  it('detects an exact duplicate invoice', () => {
    const result = match({
      duplicateCandidates: [
        {
          id: 'invoice-previous',
          vendorId: 'vendor-1',
          invoiceNumber: 'FAC-1001',
          invoiceDate: '2026-03-10T00:00:00.000Z',
          currencyCode: 'COP',
          totalAmount: '2000.0000',
        },
      ],
    });

    expect(result.outcome).toBe('DUPLICATE');
  });

  it('does not classify a same-number invoice with a different date as a duplicate', () => {
    const result = match({
      duplicateCandidates: [
        {
          id: 'invoice-other-date',
          vendorId: 'vendor-1',
          invoiceNumber: 'FAC-1001',
          invoiceDate: '2026-03-11T00:00:00.000Z',
          currencyCode: 'COP',
          totalAmount: '2000.0000',
        },
      ],
    });

    expect(result.outcome).toBe('MATCHED');
  });

  it('does not classify a same-number invoice with a different total as a duplicate', () => {
    const result = match({
      duplicateCandidates: [
        {
          id: 'invoice-other-total',
          vendorId: 'vendor-1',
          invoiceNumber: 'FAC-1001',
          invoiceDate: '2026-03-10T00:00:00.000Z',
          currencyCode: 'COP',
          totalAmount: '2001.0000',
        },
      ],
    });

    expect(result.outcome).toBe('MATCHED');
  });

  it('does not classify a same-number invoice from another vendor as a duplicate', () => {
    const result = match({
      duplicateCandidates: [
        {
          id: 'invoice-other-vendor',
          vendorId: 'vendor-2',
          invoiceNumber: 'FAC-1001',
          invoiceDate: '2026-03-10T00:00:00.000Z',
          currencyCode: 'COP',
          totalAmount: '2000.0000',
        },
      ],
    });

    expect(result.outcome).toBe('MATCHED');
  });

  it('detects vendor mismatches', () => {
    const purchaseOrder = createPurchaseOrder({ vendorId: 'vendor-2' });
    const result = match({ purchaseOrder });

    expect(result.outcome).toBe('MISMATCH');
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'VENDOR_MISMATCH' }),
    );
  });

  it('detects currency mismatches without converting amounts', () => {
    const invoice = createInvoice({ currencyCode: 'USD' });
    const result = match({ invoice });

    expect(result.outcome).toBe('MISMATCH');
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: 'CURRENCY_MISMATCH',
        details: {
          reasonCode: 'CURRENCY_MISMATCH',
          expectedCurrency: 'COP',
          actualCurrency: 'USD',
        },
      }),
    );
  });

  it('requires review when the purchase order is missing', () => {
    const result = match({ purchaseOrder: null, goodsReceipts: [] });

    expect(result.outcome).toBe('PENDING_REVIEW');
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'MISSING_PURCHASE_ORDER' }),
    );
  });

  it('requires review when no goods receipt exists', () => {
    const result = match({ goodsReceipts: [] });

    expect(result.outcome).toBe('PENDING_REVIEW');
    expect(result.findings).toContainEqual(
      expect.objectContaining({ code: 'MISSING_GOODS_RECEIPT' }),
    );
  });
});
