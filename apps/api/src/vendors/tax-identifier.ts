/**
 * Vendor tax identifiers (NIT). The pattern and the whitespace normalisation
 * are shared by the vendor API and the invoice-document confirmation flow so
 * both resolve the same vendor.
 */
export const TAX_IDENTIFIER_PATTERN = /^[0-9][0-9.-]{4,31}$/;

export function normalizeTaxIdentifier(value: string): string {
  return value.replace(/\s/g, '');
}

export function isValidTaxIdentifier(value: string): boolean {
  return TAX_IDENTIFIER_PATTERN.test(value);
}
