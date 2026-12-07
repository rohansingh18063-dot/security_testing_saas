// Written, not yet run.
import { describe, expect, it } from "vitest";
import { fixLinkForReason, pct, READINESS_LABEL, scoreText, shortCommit, toOutcome } from "./format";

describe("format", () => {
  it("pct clamps and handles missing values", () => {
    expect(pct(0.756)).toBe("76%");
    expect(pct(2)).toBe("100%");
    expect(pct(-1)).toBe("0%");
    expect(pct(null)).toBe("n/a");
    expect(pct(Number.NaN)).toBe("n/a");
  });
  it("scoreText shows n/a when hidden, zero as zero", () => {
    expect(scoreText(null)).toBe("n/a");
    expect(scoreText(0)).toBe("0");
    expect(scoreText(87.4)).toBe("87");
  });
  it("unknown outcomes are never treated as passed", () => {
    expect(toOutcome("passed")).toBe("passed");
    expect(toOutcome("mystery")).toBe("not_assessed");
  });
  it("readiness wording is qualified", () => {
    expect(READINESS_LABEL.ready_assessed_scope).toBe("Ready based on assessed scope");
    for (const v of Object.values(READINESS_LABEL)) expect(v.toLowerCase()).not.toContain("secure");
  });
  it("shortCommit shortens hashes only", () => {
    expect(shortCommit("0123456789abcdef0123")).toBe("0123456");
    expect(shortCommit("zip upload")).toBe("zip upload");
  });
  it("fixLinkForReason returns null for unknown codes", () => {
    expect(fixLinkForReason("something_else")).toBeNull();
    expect(fixLinkForReason("no_audit_yet")?.href).toBe("/audits/new");
  });
});
