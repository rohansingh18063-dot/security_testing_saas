// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  coveragePercent,
  expiryState,
  expiryText,
  isReportableStatus,
  limitFindings,
  readinessText,
  scoreText,
  sortReportFindings,
} from "./format";

describe("isReportableStatus", () => {
  it("accepts only finished audits with a result", () => {
    expect(isReportableStatus("completed")).toBe(true);
    expect(isReportableStatus("completed_partial")).toBe(true);
    expect(isReportableStatus("running")).toBe(false);
    expect(isReportableStatus("failed")).toBe(false);
  });
});

describe("expiry", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  it("rounds days up", () => {
    expect(expiryState("2026-01-01T12:00:00Z", now)).toEqual({ kind: "active", daysLeft: 1 });
    expect(expiryText({ kind: "active", daysLeft: 3 })).toBe("Expires in 3 days");
  });
  it("detects expired and unknown", () => {
    expect(expiryState("2025-12-31T00:00:00Z", now)).toEqual({ kind: "expired" });
    expect(expiryState("nope", now)).toEqual({ kind: "unknown" });
  });
});

describe("coveragePercent", () => {
  it("clamps and rounds", () => {
    expect(coveragePercent(0.756)).toBe("76%");
    expect(coveragePercent(2)).toBe("100%");
    expect(coveragePercent(Number.NaN)).toBe("unknown");
    expect(coveragePercent(null)).toBe("unknown");
  });
});

describe("scoreText", () => {
  it("never shows a number without enough coverage", () => {
    expect(scoreText(90, "insufficient_coverage")).toBe("Not enough coverage to score");
    expect(scoreText(null)).toBe("Not enough coverage to score");
    expect(scoreText(87.4)).toBe("87 / 100");
  });
});

describe("readinessText", () => {
  it("never claims secure", () => {
    for (const r of ["not_ready", "conditionally_ready", "ready_assessed_scope", "x"]) {
      expect(readinessText(r).toLowerCase()).not.toMatch(/\bsecure\b/);
    }
  });
});

describe("sortReportFindings / limitFindings", () => {
  it("sorts by severity then path without mutating", () => {
    const input = [
      { severity: "low", filePath: "b" },
      { severity: "critical", filePath: "z" },
      { severity: "critical", filePath: "a" },
    ];
    const out = sortReportFindings(input);
    expect(out.map((f) => f.filePath)).toEqual(["a", "z", "b"]);
    expect(input[0]!.filePath).toBe("b");
  });
  it("reports how many were hidden", () => {
    expect(limitFindings([1, 2, 3], 2)).toEqual({ shown: [1, 2], hidden: 1 });
    expect(limitFindings([1], 2)).toEqual({ shown: [1], hidden: 0 });
  });
});
