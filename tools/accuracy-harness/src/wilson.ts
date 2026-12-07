/** Two-sided 95% normal quantile. */
export const Z95 = 1.959963984540054;

export interface Interval {
  /** Observed proportion k / n. */
  value: number;
  lo: number;
  hi: number;
  /** Sample size the proportion is based on. */
  n: number;
}

/**
 * Wilson score interval for k successes out of n trials (default 95%).
 * Returns null when n = 0 (nothing to estimate: callers show "not measured", never a number).
 */
export function wilson(k: number, n: number, z: number = Z95): Interval | null {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
    throw new RangeError(`wilson: need integers 0 <= k <= n, got k=${k} n=${n}`);
  }
  if (n === 0) return null;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { value: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half), n };
}
