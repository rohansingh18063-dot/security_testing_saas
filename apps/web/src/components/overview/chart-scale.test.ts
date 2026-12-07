// Written, not yet run.
import { describe, expect, it } from "vitest";
import { integerTicks, linearScale, niceMax, plotTrend, polylinePoints, stackSegments } from "./chart-scale";

describe("niceMax", () => {
  it("rounds up to 1, 2, 5 or 10 times a power of ten", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(1)).toBe(1);
    expect(niceMax(3)).toBe(5);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(13)).toBe(20);
    expect(niceMax(120)).toBe(200);
  });
  it("handles NaN and infinity", () => {
    expect(niceMax(Number.NaN)).toBe(1);
    expect(niceMax(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("integerTicks", () => {
  it("starts at 0, ends at the top and is whole numbers", () => {
    const t = integerTicks(10, 5);
    expect(t[0]).toBe(0);
    expect(t[t.length - 1]).toBe(10);
    expect(t.every(Number.isInteger)).toBe(true);
  });
  it("never repeats a tick for tiny ranges", () => {
    expect(integerTicks(1, 4)).toEqual([0, 1]);
    expect(integerTicks(0, 4)).toEqual([0, 1]);
  });
});

describe("linearScale", () => {
  it("maps endpoints", () => {
    const s = linearScale(0, 10, 100, 0);
    expect(s(0)).toBe(100);
    expect(s(10)).toBe(0);
    expect(s(5)).toBe(50);
  });
  it("does not produce NaN for a zero-width domain", () => {
    expect(linearScale(3, 3, 7, 9)(3)).toBe(7);
  });
});

describe("stackSegments", () => {
  it("lays segments end to end and drops zeros", () => {
    const segs = stackSegments(
      [
        { key: "confirmed", value: 2 },
        { key: "likely", value: 0 },
        { key: "potential", value: 3 },
      ],
      (v) => v * 10,
    );
    expect(segs.map((s) => s.key)).toEqual(["confirmed", "potential"]);
    expect(segs[0]).toMatchObject({ x: 0, width: 20 });
    expect(segs[1]).toMatchObject({ x: 20, width: 30 });
  });
  it("returns nothing for an all-zero bar", () => {
    expect(stackSegments([{ key: "a", value: 0 }], (v) => v)).toEqual([]);
  });
});

describe("plotTrend", () => {
  const pts = [
    { auditId: "b", commit: "bbb", at: "2026-02-01T00:00:00Z", open: 4 },
    { auditId: "a", commit: "aaa", at: "2026-01-01T00:00:00Z", open: 0 },
  ];
  it("sorts oldest first and spaces evenly", () => {
    const { points, yMax } = plotTrend(pts, 100, 50);
    expect(points.map((p) => p.auditId)).toEqual(["a", "b"]);
    expect(points[0]).toMatchObject({ x: 0, y: 50 });
    expect(yMax).toBe(5);
    expect(points[1]?.x).toBe(100);
  });
  it("centres a single point and keeps zero at the bottom", () => {
    const { points } = plotTrend([{ auditId: "a", commit: "x", at: "2026-01-01T00:00:00Z", open: 0 }], 100, 50);
    expect(points[0]).toMatchObject({ x: 50, y: 50 });
  });
  it("handles no points", () => {
    expect(plotTrend([], 100, 50).points).toEqual([]);
  });
  it("builds a polyline string", () => {
    expect(polylinePoints([{ x: 0, y: 1.234 }, { x: 5, y: 2 }])).toBe("0,1.2 5,2");
  });
});
