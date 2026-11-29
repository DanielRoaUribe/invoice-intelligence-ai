import {
  calculateLineAmounts,
  calculateTotals,
} from './purchase-order-totals.js';

describe('purchase order totals', () => {
  it('calculates line subtotal, tax and total with exact decimals', () => {
    const line = calculateLineAmounts({
      quantity: '2.0000',
      unitPrice: '10000.0000',
      taxRate: '19',
    });

    expect(line.lineSubtotal.toFixed(4)).toBe('20000.0000');
    expect(line.taxAmount.toFixed(4)).toBe('3800.0000');
    expect(line.lineTotal.toFixed(4)).toBe('23800.0000');
  });

  it('rounds half up to four decimals at each step', () => {
    // 1.5 x 0.0001 = 0.00015, which rounds half up to 0.0002.
    const half = calculateLineAmounts({
      quantity: '1.5',
      unitPrice: '0.0001',
      taxRate: null,
    });
    expect(half.lineSubtotal.toFixed(4)).toBe('0.0002');

    // 3 x 0.3333 = 0.9999; tax 19 % = 0.189981, rounded to 0.1900.
    const taxed = calculateLineAmounts({
      quantity: '3',
      unitPrice: '0.3333',
      taxRate: '19',
    });
    expect(taxed.lineSubtotal.toFixed(4)).toBe('0.9999');
    expect(taxed.taxAmount.toFixed(4)).toBe('0.1900');
    expect(taxed.lineTotal.toFixed(4)).toBe('1.1899');
  });

  it('does not compute tax when the rate is unknown', () => {
    const line = calculateLineAmounts({
      quantity: '4',
      unitPrice: '2500',
      taxRate: null,
    });

    expect(line.taxAmount.toFixed(4)).toBe('0.0000');
    expect(line.lineTotal.toFixed(4)).toBe('10000.0000');
  });

  it('sums the already rounded lines into the header totals', () => {
    const totals = calculateTotals([
      calculateLineAmounts({ quantity: '3', unitPrice: '0.3333', taxRate: '19' }),
      calculateLineAmounts({ quantity: '2', unitPrice: '10000', taxRate: '19' }),
    ]);

    expect(totals.subtotal.toFixed(4)).toBe('20000.9999');
    expect(totals.taxAmount.toFixed(4)).toBe('3800.1900');
    expect(totals.totalAmount.toFixed(4)).toBe('23801.1899');
  });

  it('never loses a cent to floating point', () => {
    // 0.1 + 0.2 style sums must stay exact.
    const totals = calculateTotals([
      calculateLineAmounts({ quantity: '1', unitPrice: '0.1', taxRate: null }),
      calculateLineAmounts({ quantity: '1', unitPrice: '0.2', taxRate: null }),
    ]);

    expect(totals.totalAmount.toFixed(4)).toBe('0.3000');
  });
});
