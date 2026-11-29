import { allocateLargestRemainder } from './allocation.js';
import { ExactDecimal, sumDecimals } from './money.js';

const weight = (value: string) => new ExactDecimal(value);

describe('allocateLargestRemainder', () => {
  it('always adds up to exactly the total', () => {
    const shares = allocateLargestRemainder(weight('100'), [
      { key: '1', order: 1, weight: weight('10') },
      { key: '2', order: 2, weight: weight('10') },
      { key: '3', order: 3, weight: weight('10') },
    ]);

    expect(shares.get('1')!.toFixed(4)).toBe('33.3334');
    expect(shares.get('2')!.toFixed(4)).toBe('33.3333');
    expect(shares.get('3')!.toFixed(4)).toBe('33.3333');
    expect(sumDecimals([...shares.values()]).toFixed(4)).toBe('100.0000');
  });

  it('gives leftover units to the lowest order on equal fractions', () => {
    const shares = allocateLargestRemainder(weight('0.0002'), [
      { key: 'b', order: 2, weight: weight('1') },
      { key: 'a', order: 1, weight: weight('1') },
      { key: 'c', order: 3, weight: weight('1') },
    ]);

    expect(shares.get('a')!.toFixed(4)).toBe('0.0001');
    expect(shares.get('b')!.toFixed(4)).toBe('0.0001');
    expect(shares.get('c')!.toFixed(4)).toBe('0.0000');
  });

  it('is proportional to unequal weights', () => {
    const shares = allocateLargestRemainder(weight('19000'), [
      { key: '1', order: 1, weight: weight('50000') },
      { key: '2', order: 2, weight: weight('30000') },
      { key: '3', order: 3, weight: weight('20000') },
    ]);

    expect(shares.get('1')!.toFixed(4)).toBe('9500.0000');
    expect(shares.get('2')!.toFixed(4)).toBe('5700.0000');
    expect(shares.get('3')!.toFixed(4)).toBe('3800.0000');
  });

  it('keeps the sum exact for awkward weights', () => {
    const shares = allocateLargestRemainder(weight('19'), [
      { key: '1', order: 1, weight: weight('33.34') },
      { key: '2', order: 2, weight: weight('33.33') },
      { key: '3', order: 3, weight: weight('33.33') },
    ]);

    expect(sumDecimals([...shares.values()]).toFixed(4)).toBe('19.0000');
  });

  it('rejects empty or non-positive weights', () => {
    expect(() => allocateLargestRemainder(weight('10'), [])).toThrow(RangeError);
    expect(() =>
      allocateLargestRemainder(weight('10'), [
        { key: '1', order: 1, weight: weight('0') },
      ]),
    ).toThrow(RangeError);
  });
});
