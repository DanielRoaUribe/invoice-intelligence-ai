import { Prisma } from '../generated/prisma/client.js';
import {
  formatCurrencyAmount,
  serializeDiscrepancy,
} from './discrepancy-response.js';

describe('discrepancy response serialization', () => {
  it('preserves raw decimal amounts and adds consistent formatted values and references', () => {
    const result = serializeDiscrepancy(
      {
        id: 'discrepancy-1',
        type: 'PRICE_MISMATCH',
        status: 'OPEN',
        severity: 'MEDIUM',
        description: 'Invoice price exceeds the purchase-order price.',
        amountDifference: new Prisma.Decimal('60000'),
        currencyCode: 'COP',
        details: {
          code: 'PRICE_MISMATCH',
          values: {
            expectedAmount: '500000.0000',
            invoicedAmount: '560000.0000',
          },
        },
      },
      {
        invoice: { id: 'invoice-1', invoiceNumber: 'INV-1' },
        purchaseOrder: { id: 'order-1', orderNumber: 'PO-1' },
      },
    );

    expect(result).toMatchObject({
      expectedValue: '500000.0000',
      actualValue: '560000.0000',
      absoluteDifference: '60000.0000',
      currencyCode: 'COP',
      explanation: 'Invoice price exceeds the purchase-order price.',
      formattedAmounts: {
        expected: 'COP 500,000.0000',
        actual: 'COP 560,000.0000',
        absoluteDifference: 'COP 60,000.0000',
      },
      invoiceReference: { id: 'invoice-1', invoiceNumber: 'INV-1' },
      purchaseOrderReference: { id: 'order-1', orderNumber: 'PO-1' },
    });
  });

  it('formats negative decimal amounts without converting to floating point', () => {
    expect(formatCurrencyAmount('-1234567.8901', 'cop')).toBe(
      'COP -1,234,567.8901',
    );
  });
});
