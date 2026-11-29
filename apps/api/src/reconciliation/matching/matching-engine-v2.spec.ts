import {
  MatchingEngine,
  type GoodsReceiptForMatching,
  type InvoiceForMatching,
  type MatchingInput,
  type OtherInvoiceForMatching,
  type PurchaseOrderForMatching,
} from './matching-engine.js';

const engine = new MatchingEngine();

function invoiceOf(
  quantity: string,
  overrides: Partial<InvoiceForMatching> = {},
  itemOverrides: Partial<InvoiceForMatching['items'][number]> = {},
): InvoiceForMatching {
  // Unit price 1000: net = quantity x 1000, no tax.
  const net = (Number(quantity) * 1000).toFixed(4);
  return {
    id: 'invoice-b',
    vendorId: 'vendor-1',
    purchaseOrderId: 'order-1',
    invoiceNumber: 'FAC-B',
    invoiceDate: '2026-03-12T00:00:00.000Z',
    createdAt: '2026-03-12T10:00:00.000Z',
    currencyCode: 'COP',
    subtotal: net,
    taxAmount: '0.0000',
    totalAmount: net,
    items: [
      {
        id: 'invoice-b-item-1',
        lineNumber: 1,
        description: 'Office paper',
        purchaseOrderItemId: 'order-item-1',
        quantity,
        unitPrice: '1000.0000',
        taxAmount: '0.0000',
        lineTotal: net,
        ...itemOverrides,
      },
    ],
    ...overrides,
  };
}

function orderOf(
  quantity: string,
  itemOverrides: Partial<PurchaseOrderForMatching['items'][number]> = {},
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
        quantity,
        unitPrice: '1000.0000',
        ...itemOverrides,
      },
    ],
  };
}

function receiptOf(
  received: string,
  rejected = '0.0000',
): GoodsReceiptForMatching[] {
  return [
    {
      id: 'receipt-1',
      receiptNumber: 'REC-1',
      vendorId: 'vendor-1',
      items: [
        {
          purchaseOrderItemId: 'order-item-1',
          quantityReceived: received,
          quantityRejected: rejected,
        },
      ],
    },
  ];
}

function otherInvoice(
  quantity: string,
  overrides: Partial<OtherInvoiceForMatching> = {},
): OtherInvoiceForMatching {
  return {
    id: 'invoice-a',
    invoiceDate: '2026-03-10T00:00:00.000Z',
    createdAt: '2026-03-10T10:00:00.000Z',
    items: [
      {
        id: 'invoice-a-item-1',
        lineNumber: 1,
        description: 'Office paper',
        purchaseOrderItemId: 'order-item-1',
        quantity,
        unitPrice: '1000.0000',
        taxAmount: '0.0000',
        lineTotal: (Number(quantity) * 1000).toFixed(4),
      },
    ],
    ...overrides,
  };
}

function match(overrides: Partial<MatchingInput> & Pick<MatchingInput, 'invoice'>) {
  return engine.match({
    purchaseOrder: orderOf('20.0000'),
    goodsReceipts: receiptOf('10.0000'),
    duplicateCandidates: [],
    ...overrides,
  });
}

describe('MatchingEngine v2: line identification', () => {
  it('identifies a line by product code when no explicit link exists', () => {
    const result = match({
      invoice: invoiceOf('2.0000', {}, {
        purchaseOrderItemId: null,
        productCode: ' sku-1 ',
        description: 'Papel carta resma',
      }),
      purchaseOrder: orderOf('2.0000', { productCode: 'SKU-1' }),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.findings).toHaveLength(0);
    expect(result.lines[0]).toMatchObject({
      identificationMethod: 'PRODUCT_CODE',
      purchaseOrderItemId: 'order-item-1',
      lineStatus: 'MATCHED',
    });
  });

  it('prefers an explicit link over the product code and the description', () => {
    const result = match({
      invoice: invoiceOf('2.0000', {}, { productCode: 'OTHER' }),
      purchaseOrder: orderOf('2.0000', { productCode: 'SKU-1' }),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.lines[0].identificationMethod).toBe('EXPLICIT');
  });

  it('falls back to a unique normalised description', () => {
    const result = match({
      invoice: invoiceOf('2.0000', {}, {
        purchaseOrderItemId: null,
        description: '  OFFICE   paper ',
      }),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.lines[0].identificationMethod).toBe('DESCRIPTION');
    expect(result.outcome).toBe('MATCHED');
  });

  it('leaves an ambiguous line UNIDENTIFIED instead of guessing', () => {
    const order = orderOf('2.0000');
    order.items.push({ ...order.items[0], id: 'order-item-2', lineNumber: 2 });
    const result = match({
      invoice: invoiceOf('2.0000', {}, { purchaseOrderItemId: null }),
      purchaseOrder: order,
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.lines[0]).toMatchObject({
      identificationMethod: 'UNIDENTIFIED',
      lineStatus: 'UNIDENTIFIED',
      purchaseOrderItemId: null,
    });
    expect(result.findings.map((finding) => finding.code)).toContain(
      'UNMATCHED_INVOICE_ITEM',
    );
    expect(result.matchStatus).toBe('NEEDS_REVIEW');
  });
});

describe('MatchingEngine v2: cumulative invoicing', () => {
  it('flags the later invoice when two invoices jointly exceed the received quantity', () => {
    // 20 ordered, 10 received: A takes 6, B asks for 6 more.
    const later = match({
      invoice: invoiceOf('6.0000'),
      otherInvoices: [otherInvoice('6.0000')],
    });
    const finding = later.findings.find(
      (item) => item.code === 'INVOICED_QUANTITY_EXCEEDS_RECEIVED',
    );

    expect(later.matchStatus).toBe('DISCREPANCY');
    expect(finding?.details).toMatchObject({
      previouslyInvoicedQuantity: '6.0000',
      cumulativeInvoicedQuantity: '12.0000',
      overageQuantity: '2.0000',
    });
  });

  it('does not penalise the earlier invoice, whatever the execution order', () => {
    const earlier = match({
      invoice: invoiceOf('6.0000', {
        id: 'invoice-a',
        invoiceDate: '2026-03-10T00:00:00.000Z',
        createdAt: '2026-03-10T10:00:00.000Z',
        items: [
          { ...invoiceOf('6.0000').items[0], id: 'invoice-a-item-1' },
        ],
      }),
      otherInvoices: [
        otherInvoice('6.0000', {
          id: 'invoice-b',
          invoiceDate: '2026-03-12T00:00:00.000Z',
          createdAt: '2026-03-12T10:00:00.000Z',
        }),
      ],
    });

    // Only the existing partial-invoicing notice remains: no overbilling.
    expect(earlier.findings.map((item) => item.code)).toEqual([
      'INVOICED_QUANTITY_BELOW_RECEIVED',
    ]);
    expect(earlier.matchStatus).toBe('NEEDS_REVIEW');
  });

  it('flags the order limit across invoices', () => {
    const result = match({
      invoice: invoiceOf('6.0000'),
      purchaseOrder: orderOf('10.0000'),
      goodsReceipts: receiptOf('10.0000'),
      otherInvoices: [otherInvoice('6.0000')],
    });

    expect(
      result.findings.find(
        (item) => item.code === 'INVOICED_QUANTITY_EXCEEDS_ORDER',
      )?.details.overageQuantity,
    ).toBe('2.0000');
  });

  it('counts invoices whose lines are identified by product code', () => {
    const other = otherInvoice('6.0000');
    other.items[0] = {
      ...other.items[0],
      purchaseOrderItemId: null,
      productCode: 'SKU-1',
      description: 'Another description',
    };
    const result = match({
      invoice: invoiceOf('6.0000'),
      purchaseOrder: orderOf('20.0000', { productCode: 'SKU-1' }),
      otherInvoices: [other],
    });

    expect(
      result.findings.some(
        (item) => item.code === 'INVOICED_QUANTITY_EXCEEDS_RECEIVED',
      ),
    ).toBe(true);
  });

  it('ignores invoices that come later in the allocation order', () => {
    const result = match({
      invoice: invoiceOf('6.0000', { id: 'invoice-a', createdAt: '2026-03-10T10:00:00.000Z' }),
      otherInvoices: [
        otherInvoice('6.0000', {
          id: 'invoice-z',
          invoiceDate: '2026-04-01T00:00:00.000Z',
        }),
      ],
    });

    expect(
      result.findings.some((item) => item.code.includes('EXCEEDS')),
    ).toBe(false);
  });
});

describe('MatchingEngine v2: tolerances', () => {
  const priced = (unitPrice: string, total: string) =>
    invoiceOf('2.0000', { subtotal: total, totalAmount: total }, {
      unitPrice,
      lineTotal: total,
    });

  it('uses zero tolerance by default: a 0.0001 difference is a finding', () => {
    const result = match({
      invoice: priced('1000.0001', '2000.0002'),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.findings.map((item) => item.code)).toContain('PRICE_MISMATCH');
  });

  it('accepts a price difference inside an approved percentage tolerance', () => {
    const result = match({
      invoice: priced('1010.0000', '2020.0000'),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
      policy: {
        pricePercent: '1',
        priceAbsolute: '0',
        quantityPercent: '0',
        quantityAbsolute: '0',
        taxAbsolute: '0',
        totalAbsolute: '0',
      },
    });

    expect(result.findings).toHaveLength(0);
    expect(result.matchStatus).toBe('MATCHED');
  });

  it('flags a difference just outside the tolerance', () => {
    const result = match({
      invoice: priced('1010.0001', '2020.0002'),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
      policy: {
        pricePercent: '1',
        priceAbsolute: '0',
        quantityPercent: '0',
        quantityAbsolute: '0',
        taxAbsolute: '0',
        totalAbsolute: '0',
      },
    });

    expect(result.findings.map((item) => item.code)).toContain('PRICE_MISMATCH');
  });

  it('applies the quantity tolerance to ordered and received limits', () => {
    const result = match({
      invoice: invoiceOf('2.1000'),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
      policy: {
        pricePercent: '0',
        priceAbsolute: '0',
        quantityPercent: '0',
        quantityAbsolute: '0.1',
        taxAbsolute: '0',
        totalAbsolute: '0',
      },
    });

    expect(result.findings).toHaveLength(0);
  });
});

describe('MatchingEngine v2: tax and totals', () => {
  const taxed = (lineTax: string) =>
    invoiceOf('2.0000', {
      subtotal: '2000.0000',
      taxAmount: lineTax,
      totalAmount: (2000 + Number(lineTax)).toFixed(4),
    }, {
      taxAmount: lineTax,
      lineTotal: (2000 + Number(lineTax)).toFixed(4),
    });

  it('compares line tax with the rate stated by the purchase order', () => {
    const ok = match({
      invoice: taxed('380.0000'),
      purchaseOrder: orderOf('2.0000', { taxRate: '19' }),
      goodsReceipts: receiptOf('2.0000'),
    });
    expect(ok.findings).toHaveLength(0);

    const wrong = match({
      invoice: taxed('300.0000'),
      purchaseOrder: orderOf('2.0000', { taxRate: '19' }),
      goodsReceipts: receiptOf('2.0000'),
    });
    expect(wrong.findings.find((item) => item.code === 'LINE_TAX_MISMATCH')).toMatchObject({
      type: 'TAX_MISMATCH',
      amountDifference: '80.0000',
      details: { expectedValue: '380.0000', actualValue: '300.0000' },
    });
    expect(wrong.matchStatus).toBe('DISCREPANCY');
  });

  it('does not compare tax when the purchase order states no rate', () => {
    const result = match({
      invoice: taxed('300.0000'),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.findings.map((item) => item.code)).not.toContain('LINE_TAX_MISMATCH');
  });

  it('holds tax comparisons while the invoice tax is unresolved', () => {
    // Header tax 380 but lines carry 0, exactly as an unresolved document does.
    const invoice = invoiceOf('2.0000', {
      subtotal: '2000.0000',
      taxAmount: '380.0000',
      totalAmount: '2380.0000',
      taxResolutionStatus: 'NEEDS_REVIEW',
    });
    const result = match({
      invoice,
      purchaseOrder: orderOf('2.0000', { taxRate: '19' }),
      goodsReceipts: receiptOf('2.0000'),
    });
    const codes = result.findings.map((item) => item.code);

    expect(codes).toEqual(['TAX_RESOLUTION_PENDING']);
    expect(result.matchStatus).toBe('NEEDS_REVIEW');
  });

  it('still reports a header total that contradicts its own subtotal and tax', () => {
    const result = match({
      invoice: invoiceOf('2.0000', {
        subtotal: '2000.0000',
        taxAmount: '380.0000',
        totalAmount: '9999.0000',
        taxResolutionStatus: 'NEEDS_REVIEW',
      }),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.findings.map((item) => item.code)).toContain(
      'INVOICE_TOTAL_MISMATCH',
    );
  });

  it('applies the approved total tolerance to the header checks', () => {
    const invoice = invoiceOf('2.0000', {
      subtotal: '2000.0000',
      totalAmount: '2000.0100',
    });
    const strict = match({
      invoice,
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });
    const lenient = match({
      invoice,
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
      policy: {
        pricePercent: '0',
        priceAbsolute: '0',
        quantityPercent: '0',
        quantityAbsolute: '0',
        taxAbsolute: '0.01',
        totalAbsolute: '0.01',
      },
    });

    expect(strict.findings.length).toBeGreaterThan(0);
    expect(lenient.findings).toHaveLength(0);
  });
});

describe('MatchingEngine v2: status and evidence', () => {
  it('returns MATCHED when everything agrees', () => {
    const result = match({
      invoice: invoiceOf('10.0000'),
      purchaseOrder: orderOf('10.0000'),
      goodsReceipts: receiptOf('10.0000'),
    });

    expect(result.matchStatus).toBe('MATCHED');
    expect(result.outcome).toBe('MATCHED');
  });

  it('returns PARTIALLY_MATCHED when the order is only partly received and invoiced', () => {
    const result = match({
      invoice: invoiceOf('4.0000'),
      purchaseOrder: orderOf('10.0000'),
      goodsReceipts: receiptOf('4.0000'),
    });

    expect(result.findings).toHaveLength(0);
    expect(result.observations.map((item) => item.code)).toEqual(['PARTIAL_RECEIPT']);
    expect(result.matchStatus).toBe('PARTIALLY_MATCHED');
  });

  it('returns NEEDS_REVIEW without goods receipts and without purchase order', () => {
    expect(
      match({ invoice: invoiceOf('2.0000'), goodsReceipts: [] }).matchStatus,
    ).toBe('NEEDS_REVIEW');
    expect(
      match({
        invoice: invoiceOf('2.0000', { purchaseOrderId: null }),
        purchaseOrder: null,
        goodsReceipts: [],
      }).matchStatus,
    ).toBe('NEEDS_REVIEW');
  });

  it('gives DISCREPANCY precedence over NEEDS_REVIEW', () => {
    const result = match({
      invoice: invoiceOf('2.0000', { vendorId: 'vendor-2' }),
      goodsReceipts: [],
    });

    expect(result.matchStatus).toBe('DISCREPANCY');
  });

  it('describes every line with quantities, prices, tax, amounts and receipts', () => {
    const result = match({
      invoice: invoiceOf('3.0000'),
      purchaseOrder: orderOf('10.0000'),
      goodsReceipts: receiptOf('5.0000', '1.0000'),
      otherInvoices: [otherInvoice('1.0000')],
    });

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({
      lineNumber: 1,
      invoiceItemId: 'invoice-b-item-1',
      purchaseOrderItemId: 'order-item-1',
      identificationMethod: 'EXPLICIT',
      quantity: {
        ordered: '10.0000',
        received: '5.0000',
        rejected: '1.0000',
        previouslyInvoiced: '1.0000',
        invoiced: '3.0000',
        cumulativeInvoiced: '4.0000',
        outstandingToInvoice: '1.0000',
      },
      unitPrice: { purchaseOrder: '1000.0000', invoice: '1000.0000', difference: '0.0000' },
      amounts: { expectedNet: '3000.0000', invoicedNet: '3000.0000', currencyCode: 'COP' },
      goodsReceipts: [
        {
          id: 'receipt-1',
          receiptNumber: 'REC-1',
          quantityReceived: '5.0000',
          quantityRejected: '1.0000',
        },
      ],
    });
  });

  it('marks a line DISCREPANCY and lists the findings that explain it', () => {
    const result = match({
      invoice: invoiceOf('2.0000', { subtotal: '2400.0000', totalAmount: '2400.0000' }, {
        unitPrice: '1200.0000',
        lineTotal: '2400.0000',
      }),
      purchaseOrder: orderOf('2.0000'),
      goodsReceipts: receiptOf('2.0000'),
    });

    expect(result.lines[0].lineStatus).toBe('DISCREPANCY');
    expect(result.lines[0].findingKeys).toContain('price-mismatch:invoice-b-item-1');
  });

  it('is deterministic: the same input always yields the same result', () => {
    const input: MatchingInput = {
      invoice: invoiceOf('6.0000'),
      purchaseOrder: orderOf('20.0000'),
      goodsReceipts: receiptOf('10.0000'),
      duplicateCandidates: [],
      otherInvoices: [otherInvoice('6.0000')],
    };

    expect(engine.match(input)).toEqual(engine.match(input));
  });
});
