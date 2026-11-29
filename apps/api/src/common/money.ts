import { Prisma } from '../generated/prisma/client.js';

/**
 * Exact decimal arithmetic for every monetary and quantity calculation.
 * Rounding is ROUND_HALF_UP at four decimals, matching the matching engine and
 * the NUMERIC(19,4) / NUMERIC(18,4) database columns. Never use `number`.
 */
export const ExactDecimal = Prisma.Decimal.clone({
  precision: 40,
  rounding: Prisma.Decimal.ROUND_HALF_UP,
});

export type ExactDecimalValue = InstanceType<typeof ExactDecimal>;

export const MONEY_SCALE = 4;

export function toDecimal(
  value: string | Prisma.Decimal,
  field = 'value',
): ExactDecimalValue {
  const parsed = new ExactDecimal(value.toString());
  if (!parsed.isFinite()) {
    throw new TypeError(`${field} must be a finite decimal value.`);
  }
  return parsed;
}

export function roundMoney(value: ExactDecimalValue): ExactDecimalValue {
  return value.toDecimalPlaces(MONEY_SCALE, ExactDecimal.ROUND_HALF_UP);
}

/** Canonical four-decimal string used by every API response. */
export function formatDecimal(value: string | Prisma.Decimal): string {
  return roundMoney(toDecimal(value)).toFixed(MONEY_SCALE);
}

export function zero(): ExactDecimalValue {
  return new ExactDecimal(0);
}

export function sumDecimals(
  values: Array<string | Prisma.Decimal>,
): ExactDecimalValue {
  return values.reduce<ExactDecimalValue>(
    (total, value) => total.plus(toDecimal(value)),
    zero(),
  );
}
