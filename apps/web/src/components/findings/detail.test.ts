// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  availableActions,
  describeSeverityBasis,
  displayStatus,
  expiryToIso,
  fixText,
  validateJustification,
  verificationEvidence,
  type EventLike,
} from "./detail";

const ev = (over: Partial<EventLike>): EventLike => ({
  id: "1",
  type: "detected",
  actorUserId: null,
  justification: null,
  payload: {},
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("availableActions", () => {
  it("never offers a manual resolve", () => {
    for (const s of ["open", "acknowledged", "accepted_risk", "false_positive", "verified_resolved", "reopened", "weird"]) {
      expect(availableActions(s)).not.toContain("resolve" as never);
    }
  });
  it("offers reopen from closed-ish states and nothing for unknown", () => {
    expect(availableActions("accepted_risk")).toEqual(["reopen"]);
    expect(availableActions("open")).toContain("acknowledge");
    expect(availableActions("weird")).toEqual([]);
  });
});

describe("validateJustification / expiryToIso", () => {
  it("requires at least 10 trimmed characters", () => {
    expect(validateJustification("short")).not.toBeNull();
    expect(validateJustification("          x")).not.toBeNull();
    expect(validateJustification("a real reason here")).toBeNull();
  });
  it("accepts only future dates", () => {
    const now = new Date("2026-06-01T12:00:00");
    expect(expiryToIso("", now)).toBeNull();
    expect(expiryToIso("2026-05-01", now)).toBeNull();
    expect(expiryToIso("garbage", now)).toBeNull();
    expect(expiryToIso("2026-07-01", now)).not.toBeNull();
  });
});

describe("verification evidence", () => {
  it("is null without a verified event", () => {
    expect(verificationEvidence([ev({ type: "detected" })])).toBeNull();
    expect(displayStatus("verified_resolved", false)).toBe("Resolved (no evidence recorded)");
  });
  it("reads audit and scanner from the newest verified event", () => {
    const e = verificationEvidence([
      ev({ type: "verified", createdAt: "2026-01-02T00:00:00Z", payload: { auditId: "a1", scanner: "gitleaks", scannerVersion: "8.0" } }),
      ev({ type: "verified", createdAt: "2026-03-02T00:00:00Z", payload: { auditId: "a2", scanner: 5 } }),
    ]);
    expect(e).toEqual({ auditId: "a2", scanner: null, scannerVersion: null, at: "2026-03-02T00:00:00Z" });
    expect(displayStatus("verified_resolved", true)).toBe("Verified resolved");
  });
});

describe("describeSeverityBasis", () => {
  it("says so when signals are missing", () => {
    const d = describeSeverityBasis({ scannerSeverity: "high", unavailableSignals: ["epss", "kev"], adjustments: [] });
    expect(d.lines.find((l) => l.label === "CVSS score")!.value).toBe("Not available");
    expect(d.unavailable).toHaveLength(2);
  });
  it("formats numbers and adjustments and tolerates garbage", () => {
    const d = describeSeverityBasis({
      scannerSeverity: "medium",
      cvssScore: 7.5,
      epss: 0.123,
      kev: true,
      reachability: "reachable",
      adjustments: [{ rule: "r", from: "medium", to: "high", reason: "Listed as exploited." }, 5, { from: 1 }],
    });
    expect(d.lines.find((l) => l.label === "CVSS score")!.value).toBe("7.5");
    expect(d.lines.find((l) => l.label.startsWith("EPSS"))!.value).toBe("12.3%");
    expect(d.adjustments).toEqual(["Changed from Medium to High. Listed as exploited."]);
    expect(describeSeverityBasis(null).lines.length).toBeGreaterThan(0);
  });
});

describe("fixText", () => {
  it("handles missing package and missing fixed version", () => {
    expect(fixText(null)).toBeNull();
    expect(fixText({ name: "x", installedVersion: "1.0.0", fixedVersion: null })).toContain("No fixed version");
    expect(fixText({ name: "x", installedVersion: "1.0.0", fixedVersion: "1.2.0" })).toContain("1.2.0");
  });
});
