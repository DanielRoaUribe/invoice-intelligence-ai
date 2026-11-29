import { ExactDecimal, type ExactDecimalValue, zero } from './money.js';

export interface AllocationWeight {
  key: string;
  /** Tie-break: the lower value wins the remainder. */
  order: number;
  weight: ExactDecimalValue;
}

/**
 * Largest-remainder allocation at four decimals. The exact share of each key
 * is `total * weight / sum(weights)`, truncated to four decimals; the units of
 * 0.0001 left over go to the largest truncated fractions (ties: lowest
 * `order`). The result always sums to exactly `total`.
 */
export function allocateLargestRemainder(
  total: ExactDecimalValue,
  weights: AllocationWeight[],
): Map<string, ExactDecimalValue> {
  const weightSum = weights.reduce(
    (sum, item) => sum.plus(item.weight),
    zero(),
  );
  if (weights.length === 0 || weightSum.lte(0)) {
    throw new RangeError('Allocation weights must be positive.');
  }
  const unit = new ExactDecimal('0.0001');
  const shares = weights.map((item) => {
    const exact = total.times(item.weight).div(weightSum);
    const truncated = exact.toDecimalPlaces(4, ExactDecimal.ROUND_DOWN);
    return { item, truncated, fraction: exact.minus(truncated) };
  });
  const allocated = shares.reduce(
    (sum, share) => sum.plus(share.truncated),
    zero(),
  );
  let remaining = total.minus(allocated);
  const ranked = [...shares].sort(
    (left, right) =>
      right.fraction.comparedTo(left.fraction) ||
      left.item.order - right.item.order,
  );
  const result = new Map<string, ExactDecimalValue>(
    shares.map((share) => [share.item.key, share.truncated]),
  );
  for (const share of ranked) {
    if (remaining.lte(0)) {
      break;
    }
    result.set(share.item.key, result.get(share.item.key)!.plus(unit));
    remaining = remaining.minus(unit);
  }
  return result;
}
