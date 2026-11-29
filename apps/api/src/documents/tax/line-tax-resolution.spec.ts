import { ExactDecimal, sumDecimals } from '../../common/money.js';
import { resolveLineTaxes } from './line-tax-resolution.js';

const header = {
  subtotal: '100000.0000',
  taxAmount: '19000.0000',
  totalAmount: '119000.0000',
};

function assertConsistentInvariant(
  result: ReturnType<typeof resolveLineTaxes>,
  headerTax: string,
) {
  if (result.status === 'CONSISTENT') {
    expect(sumDecimals(result.lines.map((line) => line.taxAmount)).toFixed(4)).toBe(
      new ExactDecimal(headerTax).toFixed(4),
    );
  }
}

describe('resolveLineTaxes', () => {
  it('keeps the tax the document printed for each line', () => {
    const result = resolveLineTaxes(
      { subtotal: '30000.0000', taxAmount: '5700.0000', totalAmount: '35700.0000' },
      [
        { lineNumber: 1, netAmount: '10000.0000', taxAmount: '1900.0000' },
        { lineNumber: 2, netAmount: '20000.0000', taxAmount: '3800.0000' },
      ],
    );

    expect(result.status).toBe('CONSISTENT');
    expect(result.method).toBe('EXTRACTED_LINE');
    expect(result.lines.map((line) => line.taxAmount.toFixed(4))).toEqual([
      '1900.0000',
      '3800.0000',
    ]);
    expect(result.lines[0].originalTaxAmount?.toFixed(4)).toBe('1900.0000');
    assertConsistentInvariant(result, '5700');
  });

  it('flags lines that do not add up to the header instead of adjusting them', () => {
    const result = resolveLineTaxes(
      { subtotal: '30000.0000', taxAmount: '5700.0000', totalAmount: '35700.0000' },
      [
        { lineNumber: 1, netAmount: '10000.0000', taxAmount: '1900.0000' },
        { lineNumber: 2, netAmount: '20000.0000', taxAmount: '3000.0000' },
      ],
    );

    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.reasons).toEqual(['TAX_LINES_HEADER_MISMATCH']);
    expect(result.lines[1].taxAmount.toFixed(4)).toBe('3000.0000');
  });

  it('derives line tax from a printed per-line rate', () => {
    const result = resolveLineTaxes(header, [
      { lineNumber: 1, netAmount: '100000.0000', taxRate: '19' },
    ]);

    expect(result.status).toBe('CONSISTENT');
    expect(result.method).toBe('DERIVED_FROM_RATE');
    expect(result.lines[0].taxAmount.toFixed(4)).toBe('19000.0000');
    expect(result.lines[0].originalTaxAmount).toBeNull();
    assertConsistentInvariant(result, '19000');
  });

  it('allocates header tax by net when one declared rate is proven by the totals', () => {
    const result = resolveLineTaxes({ ...header, taxRate: '19' }, [
      { lineNumber: 1, netAmount: '50000.0000' },
      { lineNumber: 2, netAmount: '30000.0000' },
      { lineNumber: 3, netAmount: '20000.0000' },
    ]);

    expect(result.status).toBe('CONSISTENT');
    expect(result.method).toBe('ALLOCATED_DECLARED_RATE');
    expect(result.lines.map((line) => line.taxAmount.toFixed(4))).toEqual([
      '9500.0000',
      '5700.0000',
      '3800.0000',
    ]);
    expect(result.lines.every((line) => line.taxRate?.toFixed(0) === '19')).toBe(
      true,
    );
    assertConsistentInvariant(result, '19000');
  });

  it('keeps the allocation exact when shares do not divide evenly', () => {
    const result = resolveLineTaxes(
      { subtotal: '100.0000', taxAmount: '19.0000', totalAmount: '119.0000', taxRate: '19' },
      [
        { lineNumber: 1, netAmount: '33.3400' },
        { lineNumber: 2, netAmount: '33.3300' },
        { lineNumber: 3, netAmount: '33.3300' },
      ],
    );

    expect(result.status).toBe('CONSISTENT');
    assertConsistentInvariant(result, '19');
  });

  it('needs review when the declared rate is not supported by the totals', () => {
    const result = resolveLineTaxes(
      { ...header, taxAmount: '18000.0000', totalAmount: '118000.0000', taxRate: '19' },
      [{ lineNumber: 1, netAmount: '100000.0000' }],
    );

    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.reasons).toEqual(['TAX_DECLARED_RATE_NOT_SUPPORTED_BY_TOTALS']);
    expect(result.lines[0].taxAmount.toFixed(4)).toBe('0.0000');
    expect(result.lines[0].taxSource).toBe('UNRESOLVED');
  });

  it('accepts an explicit zero header tax', () => {
    const result = resolveLineTaxes(
      { subtotal: '5000.0000', taxAmount: '0.0000', totalAmount: '5000.0000' },
      [{ lineNumber: 1, netAmount: '5000.0000' }],
    );

    expect(result.status).toBe('CONSISTENT');
    expect(result.method).toBe('ZERO_DECLARED');
  });

  it('never invents a rate: header tax without a basis needs review', () => {
    const result = resolveLineTaxes(header, [
      { lineNumber: 1, netAmount: '60000.0000' },
      { lineNumber: 2, netAmount: '40000.0000' },
    ]);

    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.reasons).toEqual(['TAX_BASE_NOT_JUSTIFIED']);
    expect(result.lines.every((line) => line.taxAmount.isZero())).toBe(true);
    expect(result.lines.every((line) => line.taxSource === 'UNRESOLVED')).toBe(true);
    // The implied rate is informative only and is never applied.
    expect(result.details.impliedRate).toBe('19.0000');
  });

  it('detects prices that look tax-inclusive', () => {
    const result = resolveLineTaxes(header, [
      { lineNumber: 1, netAmount: '119000.0000' },
    ]);

    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.reasons).toEqual(['TAX_INCLUSIVE_SUSPECTED']);
  });

  it('does not mix lines with and without tax data', () => {
    const result = resolveLineTaxes(header, [
      { lineNumber: 1, netAmount: '60000.0000', taxAmount: '11400.0000' },
      { lineNumber: 2, netAmount: '40000.0000' },
    ]);

    expect(result.status).toBe('NEEDS_REVIEW');
    expect(result.reasons).toEqual(['TAX_PARTIAL_LINE_DATA']);
    expect(result.lines[0].taxAmount.toFixed(4)).toBe('11400.0000');
    expect(result.lines[1].taxAmount.toFixed(4)).toBe('0.0000');
  });
});
