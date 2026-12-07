import { describe, expect, it } from 'vitest';
import { wilson } from './wilson.js';

// Reference values: standard Wilson score interval, z = 1.959964 (checked against published tables).
describe('wilson', () => {
  it('9/9 -> lower about 0.701, upper 1', () => {
    const w = wilson(9, 9)!;
    expect(w.value).toBe(1);
    expect(w.lo).toBeCloseTo(0.7008, 3);
    expect(w.hi).toBe(1);
    expect(w.n).toBe(9);
  });
  it('0/10 -> upper about 0.2775, lower 0', () => {
    const w = wilson(0, 10)!;
    expect(w.lo).toBe(0);
    expect(w.hi).toBeCloseTo(0.2775, 3);
  });
  it('5/10 -> about [0.2366, 0.7634]', () => {
    const w = wilson(5, 10)!;
    expect(w.lo).toBeCloseTo(0.2366, 3);
    expect(w.hi).toBeCloseTo(0.7634, 3);
  });
  it('13/14 -> about [0.6858, 0.9873]', () => {
    const w = wilson(13, 14)!;
    expect(w.lo).toBeCloseTo(0.6858, 3);
    expect(w.hi).toBeCloseTo(0.9873, 3);
  });
  it('is symmetric: wilson(k,n) mirrors wilson(n-k,n)', () => {
    const a = wilson(3, 20)!, b = wilson(17, 20)!;
    expect(a.lo).toBeCloseTo(1 - b.hi, 10);
    expect(a.hi).toBeCloseTo(1 - b.lo, 10);
  });
  it('returns null for n = 0 and rejects impossible input', () => {
    expect(wilson(0, 0)).toBeNull();
    expect(() => wilson(2, 1)).toThrow(RangeError);
    expect(() => wilson(-1, 3)).toThrow(RangeError);
    expect(() => wilson(1.5, 3)).toThrow(RangeError);
  });
  it('narrows as N grows at the same proportion', () => {
    const small = wilson(9, 10)!, big = wilson(90, 100)!;
    expect(big.hi - big.lo).toBeLessThan(small.hi - small.lo);
  });
});
