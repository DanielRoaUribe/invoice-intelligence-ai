import { allocateLargestRemainder } from '../../common/allocation.js';
import {
  type ExactDecimalValue,
  formatDecimal,
  roundMoney,
  sumDecimals,
  toDecimal,
  zero,
} from '../../common/money.js';

export type LineTaxSourceValue =
  | 'EXTRACTED_LINE'
  | 'DERIVED_FROM_RATE'
  | 'ALLOCATED_DECLARED_RATE'
  | 'ZERO_DECLARED'
  | 'UNRESOLVED';

export interface TaxResolutionHeader {
  subtotal: string;
  /** Tax declared by the document header. */
  taxAmount: string;
  totalAmount: string;
  /** Single tax rate (percentage) printed by the document, when there is one. */
  taxRate?: string | null;
}

export interface TaxResolutionLine {
  lineNumber: number;
  /** Net amount of the line (quantity x unit price, before tax). */
  netAmount: string;
  /** Tax the document printed for this line, when it did. */
  taxAmount?: string | null;
  /** Tax rate (percentage) the document printed for this line, when it did. */
  taxRate?: string | null;
}

export interface ResolvedLineTax {
  lineNumber: number;
  /** Tax assigned to the line; the matching engine reads this value. */
  taxAmount: ExactDecimalValue;
  /** Tax exactly as extracted from the document; null when it had none. */
  originalTaxAmount: ExactDecimalValue | null;
  taxRate: ExactDecimalValue | null;
  taxSource: LineTaxSourceValue;
}

export type TaxResolutionStatusValue = 'CONSISTENT' | 'NEEDS_REVIEW';

export interface TaxResolution {
  status: TaxResolutionStatusValue;
  /** How the line taxes were obtained (same vocabulary as LineTaxSource). */
  method: LineTaxSourceValue;
  reasons: string[];
  lines: ResolvedLineTax[];
  details: Record<string, string | string[] | null>;
}

/**
 * Decides the tax of every invoice line from what the document actually says.
 *
 * Nothing is invented. Rules, in priority order:
 *  1. Every line carries its own tax: keep it. Consistent only when the lines
 *     add up to the header tax exactly.
 *  2. Every line carries a rate: derive round(net x rate / 100).
 *  3. The document declares one rate and the header tax equals subtotal x rate
 *     (exactly), with the line nets adding up to the subtotal: that proves the
 *     whole net is taxed at that rate, so the header tax is allocated by the
 *     largest-remainder method proportionally to the line nets.
 *  4. The header declares zero tax and nothing contradicts it.
 *  5. Anything else (header tax without rate or line data, several rates,
 *     partial line data, prices that look tax-inclusive) needs review. Lines
 *     are left at zero tax with source UNRESOLVED.
 *
 * Comparisons are exact at four decimals; no tolerance is assumed. Header tax
 * stays the declared total: lines only split it, so it is never counted twice.
 */
export function resolveLineTaxes(
  header: TaxResolutionHeader,
  lines: TaxResolutionLine[],
): TaxResolution {
  const headerTax = roundMoney(toDecimal(header.taxAmount, 'taxAmount'));
  const subtotal = roundMoney(toDecimal(header.subtotal, 'subtotal'));
  const total = roundMoney(toDecimal(header.totalAmount, 'totalAmount'));
  const nets = lines.map((line) =>
    roundMoney(toDecimal(line.netAmount, 'netAmount')),
  );
  const netSum = sumDecimals(nets);
  const baseDetails = {
    headerTax: formatDecimal(headerTax),
    lineNetTotal: formatDecimal(netSum),
  };

  const unresolved = (
    reasons: string[],
    extra: Record<string, string | string[] | null> = {},
    keepExtracted = false,
  ): TaxResolution => ({
    status: 'NEEDS_REVIEW',
    method: 'UNRESOLVED',
    reasons,
    lines: lines.map((line) => {
      const extracted =
        keepExtracted && line.taxAmount != null
          ? roundMoney(toDecimal(line.taxAmount))
          : null;
      return {
        lineNumber: line.lineNumber,
        taxAmount: extracted ?? zero(),
        originalTaxAmount: extracted,
        taxRate: null,
        taxSource: extracted ? 'EXTRACTED_LINE' : 'UNRESOLVED',
      };
    }),
    details: { ...baseDetails, ...extra },
  });

  const withAmount = lines.filter((line) => line.taxAmount != null);
  const withRate = lines.filter((line) => line.taxRate != null);

  // 1. Per-line tax printed by the document.
  if (withAmount.length > 0) {
    if (withAmount.length !== lines.length) {
      return unresolved(['TAX_PARTIAL_LINE_DATA'], {}, true);
    }
    const resolved = lines.map((line) => {
      const amount = roundMoney(toDecimal(line.taxAmount!));
      return {
        lineNumber: line.lineNumber,
        taxAmount: amount,
        originalTaxAmount: amount,
        taxRate: line.taxRate == null ? null : toDecimal(line.taxRate),
        taxSource: 'EXTRACTED_LINE' as const,
      };
    });
    const linesTax = sumDecimals(resolved.map((line) => line.taxAmount));
    const consistent = linesTax.eq(headerTax);
    return {
      status: consistent ? 'CONSISTENT' : 'NEEDS_REVIEW',
      method: 'EXTRACTED_LINE',
      reasons: consistent ? [] : ['TAX_LINES_HEADER_MISMATCH'],
      lines: resolved,
      details: { ...baseDetails, lineTaxTotal: formatDecimal(linesTax) },
    };
  }

  // 2. Per-line rate printed by the document.
  if (withRate.length > 0) {
    if (withRate.length !== lines.length) {
      return unresolved(['TAX_PARTIAL_LINE_DATA']);
    }
    const resolved = lines.map((line, index) => {
      const rate = toDecimal(line.taxRate!);
      return {
        lineNumber: line.lineNumber,
        taxAmount: roundMoney(nets[index].times(rate).div(100)),
        originalTaxAmount: null,
        taxRate: rate,
        taxSource: 'DERIVED_FROM_RATE' as const,
      };
    });
    const linesTax = sumDecimals(resolved.map((line) => line.taxAmount));
    const consistent = linesTax.eq(headerTax);
    return {
      status: consistent ? 'CONSISTENT' : 'NEEDS_REVIEW',
      method: 'DERIVED_FROM_RATE',
      reasons: consistent ? [] : ['TAX_LINES_HEADER_MISMATCH'],
      lines: resolved,
      details: { ...baseDetails, lineTaxTotal: formatDecimal(linesTax) },
    };
  }

  // No line-level tax information from here on.
  const declaredRate =
    header.taxRate == null ? null : toDecimal(header.taxRate, 'taxRate');

  // 3. One declared rate, proven by the totals.
  if (declaredRate && declaredRate.gt(0)) {
    const supported =
      headerTax.gt(0) &&
      netSum.eq(subtotal) &&
      netSum.gt(0) &&
      roundMoney(subtotal.times(declaredRate).div(100)).eq(headerTax);
    if (!supported) {
      return unresolved(['TAX_DECLARED_RATE_NOT_SUPPORTED_BY_TOTALS'], {
        declaredRate: declaredRate.toFixed(6),
      });
    }
    const shares = allocateLargestRemainder(
      headerTax,
      lines.map((line, index) => ({
        key: String(line.lineNumber),
        order: line.lineNumber,
        weight: nets[index],
      })),
    );
    return {
      status: 'CONSISTENT',
      method: 'ALLOCATED_DECLARED_RATE',
      reasons: [],
      lines: lines.map((line) => ({
        lineNumber: line.lineNumber,
        taxAmount: shares.get(String(line.lineNumber))!,
        originalTaxAmount: null,
        taxRate: declaredRate,
        taxSource: 'ALLOCATED_DECLARED_RATE' as const,
      })),
      details: {
        ...baseDetails,
        declaredRate: declaredRate.toFixed(6),
        allocation: 'LARGEST_REMAINDER_BY_NET',
      },
    };
  }

  // 4. Explicit zero tax.
  if (headerTax.isZero()) {
    return {
      status: 'CONSISTENT',
      method: 'ZERO_DECLARED',
      reasons: [],
      lines: lines.map((line) => ({
        lineNumber: line.lineNumber,
        taxAmount: zero(),
        originalTaxAmount: null,
        taxRate: null,
        taxSource: 'ZERO_DECLARED' as const,
      })),
      details: baseDetails,
    };
  }

  // 5. Header tax with no justifiable basis to split it.
  const priceIncludesTax = netSum.eq(total);
  return unresolved(
    [priceIncludesTax ? 'TAX_INCLUSIVE_SUSPECTED' : 'TAX_BASE_NOT_JUSTIFIED'],
    {
      // Informational only; it is never applied.
      impliedRate: subtotal.gt(0)
        ? headerTax.div(subtotal).times(100).toFixed(4)
        : null,
    },
  );
}
