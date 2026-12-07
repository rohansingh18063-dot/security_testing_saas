// Written, not yet run.
import { describe, expect, it } from "vitest";
import { formatEstimate, outcomeForReason } from "./plan-format";

describe("formatEstimate", () => {
  it("handles zero and invalid input honestly", () => {
    expect(formatEstimate(0)).toBe("no analysis time");
    expect(formatEstimate(Number.NaN)).toBe("no analysis time");
  });
  it("rounds to minutes and hours", () => {
    expect(formatEstimate(30)).toBe("under 1 minute");
    expect(formatEstimate(60)).toBe("about 1 minute");
    expect(formatEstimate(400)).toBe("about 7 minutes");
    expect(formatEstimate(3600)).toBe("about 1 hour");
    expect(formatEstimate(5400)).toBe("about 1 hour 30 min");
  });
});

describe("outcomeForReason", () => {
  it("never maps a skipped module to passed", () => {
    for (const code of ["module_not_implemented", "mode_b_disabled", "no_live_target", "live_scans_disabled", "x_unknown"]) {
      expect(outcomeForReason(code)).toBe("not_assessed");
    }
  });
  it("maps stack mismatch to not applicable and unselected to nothing", () => {
    expect(outcomeForReason("stack_not_applicable")).toBe("not_applicable");
    expect(outcomeForReason("not_selected")).toBeNull();
  });
});
