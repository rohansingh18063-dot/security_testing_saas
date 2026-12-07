import { describe, expect, it } from "vitest";
import { formatUtc, parseStatus } from "./status-data";
import { accuracyReportUrl } from "../methodology/methodology-content";

const base = {
  generatedAt: "2026-12-01T00:00:00.000Z",
  components: [{ key: "api", name: "API", description: "d", state: "operational" }],
  openIncidents: [],
  recentIncidents: [],
};

describe("parseStatus", () => {
  it("accepts a well-formed response", () => {
    expect(parseStatus(base)?.components).toHaveLength(1);
  });
  it("returns null (honest 'could not load' state) for malformed input", () => {
    expect(parseStatus(null)).toBeNull();
    expect(parseStatus({ ...base, generatedAt: "nope" })).toBeNull();
    expect(parseStatus({ ...base, openIncidents: "x" })).toBeNull();
  });
  it("drops components with an unknown state instead of showing them as operational", () => {
    const s = parseStatus({ ...base, components: [{ key: "x", name: "X", description: "d", state: "fine" }] });
    expect(s?.components).toEqual([]);
  });
  it("keeps markup as inert text and bounds lengths", () => {
    const s = parseStatus({
      ...base,
      openIncidents: [
        {
          id: "1", title: "<img src=x onerror=alert(1)>" + "a".repeat(500), impact: "degraded", status: "monitoring",
          componentKeys: ["api"], startedAt: "2026-11-30T10:00:00Z", resolvedAt: null, updates: [],
        },
      ],
    });
    expect(s!.openIncidents[0]!.title.length).toBeLessThanOrEqual(140);
    expect(s!.openIncidents[0]!.title.startsWith("<img")).toBe(true); // stays a string; React escapes it on render
  });
});

describe("formatUtc", () => {
  it("is locale independent", () => {
    expect(formatUtc("2026-12-01T09:05:00.000Z")).toBe("2026-12-01 09:05 UTC");
  });
});

describe("accuracyReportUrl", () => {
  it("only links https URLs", () => {
    expect(accuracyReportUrl(undefined)).toBeNull();
    expect(accuracyReportUrl("javascript:alert(1)")).toBeNull();
    expect(accuracyReportUrl("http://example.com/r")).toBeNull();
    expect(accuracyReportUrl("https://example.com/r")).toBe("https://example.com/r");
  });
});
