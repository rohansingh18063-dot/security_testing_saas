// Pure chart helpers (no React, no DOM) so they can be unit tested.
// Used by RiskBars and TrendLine on /risk-trends.

/** Round a maximum up to a "nice" axis end (1, 2, 5 x 10^n). Never below 1. */
export function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 1) return 1;
  const exp = Math.floor(Math.log10(max));
  const base = 10 ** exp;
  const frac = max / base;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  return nice * base;
}

/** Integer tick values from 0 to `end` (inclusive), about `count` intervals. Counts are whole numbers. */
export function integerTicks(end: number, count = 4): number[] {
  const top = Math.max(1, Math.ceil(end));
  const step = Math.max(1, Math.ceil(top / Math.max(1, count)));
  const out: number[] = [];
  for (let v = 0; v < top; v += step) out.push(v);
  out.push(top);
  return out;
}

/** Linear map from [d0,d1] to [r0,r1]. A zero-width domain maps to the range start (no NaN). */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => r0;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export interface Segment {
  key: string;
  value: number;
  /** Start and width in the range units (e.g. pixels). */
  x: number;
  width: number;
}

/**
 * Lay out one stacked bar. `scale` maps a count to a length. Zero-value parts
 * are dropped so no empty mark is drawn. Parts keep the input order.
 */
export function stackSegments(parts: readonly { key: string; value: number }[], scale: (v: number) => number): Segment[] {
  const zero = scale(0);
  let acc = 0;
  const out: Segment[] = [];
  for (const p of parts) {
    if (!(p.value > 0)) continue;
    const x = scale(acc);
    acc += p.value;
    out.push({ key: p.key, value: p.value, x, width: scale(acc) - x });
  }
  // Keep the first segment anchored at the scale origin even for odd scales.
  if (out.length > 0 && out[0]) out[0].x = zero;
  return out;
}

export interface TrendPoint {
  auditId: string;
  commit: string;
  at: string;
  open: number;
}

export interface PlotPoint extends TrendPoint {
  x: number;
  y: number;
}

/**
 * Position trend points in a width x height box. Points are spaced evenly by
 * audit order (not by time): audits are events, and uneven gaps would hide
 * closely spaced runs. Input is sorted oldest first by `at`; a single point is
 * centred. The y axis runs from 0 (bottom) so a rise is never exaggerated.
 */
export function plotTrend(
  points: readonly TrendPoint[],
  width: number,
  height: number,
): { points: PlotPoint[]; yMax: number } {
  const sorted = [...points].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const yMax = niceMax(Math.max(0, ...sorted.map((p) => p.open)));
  const sy = linearScale(0, yMax, height, 0);
  const n = sorted.length;
  const sx = linearScale(0, Math.max(1, n - 1), 0, width);
  return {
    yMax,
    points: sorted.map((p, i) => ({ ...p, x: n === 1 ? width / 2 : sx(i), y: sy(p.open) })),
  };
}

/** SVG polyline `points` attribute for plotted points. */
export function polylinePoints(points: readonly { x: number; y: number }[]): string {
  return points.map((p) => `${round1(p.x)},${round1(p.y)}`).join(" ");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
