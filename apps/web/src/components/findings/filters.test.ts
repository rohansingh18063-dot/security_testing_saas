// Written, not yet run.
import { describe, expect, it } from "vitest";
import { buildExportQuery, buildFindingsQuery, canBulkAcknowledge, EMPTY_FILTERS, hasActiveFilters, sanitizeFilters } from "./filters";
import { MAX_SAVED_VIEWS, parseSavedViews, removeView, serializeSavedViews, upsertView } from "./saved-views";

const PID = "123e4567-e89b-12d3-a456-426614174000";

describe("buildFindingsQuery", () => {
  it("sends only the limit when no filter is set", () => {
    expect(buildFindingsQuery(EMPTY_FILTERS)).toBe("limit=50");
  });

  it("includes valid filters and a non-zero offset", () => {
    const qs = new URLSearchParams(
      buildFindingsQuery({ ...EMPTY_FILTERS, projectId: PID, moduleId: "05", severity: "high", status: "open", q: " lodash " }, { offset: 50 }),
    );
    expect(qs.get("projectId")).toBe(PID);
    expect(qs.get("moduleId")).toBe("05");
    expect(qs.get("severity")).toBe("high");
    expect(qs.get("status")).toBe("open");
    expect(qs.get("q")).toBe("lodash");
    expect(qs.get("offset")).toBe("50");
  });

  it("drops unknown values instead of sending them", () => {
    const qs = new URLSearchParams(
      buildFindingsQuery({ ...EMPTY_FILTERS, severity: "urgent", status: "resolved", moduleId: "99", projectId: "not-a-uuid" }),
    );
    expect([...qs.keys()]).toEqual(["limit"]);
  });

  it("clamps the page size and offset", () => {
    const qs = new URLSearchParams(buildFindingsQuery(EMPTY_FILTERS, { limit: 5000, offset: -3 }));
    expect(qs.get("limit")).toBe("100");
    expect(qs.has("offset")).toBe(false);
  });

  it("encodes special characters in the search text", () => {
    const qs = buildFindingsQuery({ ...EMPTY_FILTERS, q: "a&b=c" });
    expect(qs).toContain("q=a%26b%3Dc");
  });
});

describe("buildExportQuery", () => {
  it("keeps filters but not paging", () => {
    const qs = new URLSearchParams(buildExportQuery({ ...EMPTY_FILTERS, severity: "critical" }));
    expect(qs.get("severity")).toBe("critical");
    expect(qs.has("limit")).toBe(false);
    expect(qs.has("offset")).toBe(false);
  });
});

describe("filter helpers", () => {
  it("hasActiveFilters ignores invalid values", () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, severity: "nope" })).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, status: "open" })).toBe(true);
  });

  it("sanitizeFilters survives non-object input", () => {
    expect(sanitizeFilters(null)).toEqual(EMPTY_FILTERS);
    expect(sanitizeFilters("x")).toEqual(EMPTY_FILTERS);
    expect(sanitizeFilters({ q: 5 })).toEqual(EMPTY_FILTERS);
  });

  it("bulk acknowledge applies to open and reopened only", () => {
    expect(canBulkAcknowledge("open")).toBe(true);
    expect(canBulkAcknowledge("reopened")).toBe(true);
    expect(canBulkAcknowledge("accepted_risk")).toBe(false);
    expect(canBulkAcknowledge("verified_resolved")).toBe(false);
  });
});

describe("saved views", () => {
  it("returns an empty list for missing or broken storage", () => {
    expect(parseSavedViews(null)).toEqual([]);
    expect(parseSavedViews("")).toEqual([]);
    expect(parseSavedViews("{not json")).toEqual([]);
    expect(parseSavedViews('{"name":"x"}')).toEqual([]);
  });

  it("drops bad entries, duplicate names and sanitizes filters", () => {
    const raw = JSON.stringify([
      { name: "Critical open", filters: { severity: "critical", status: "open", extra: "x" } },
      { name: "Critical open", filters: { severity: "low" } },
      { name: "   ", filters: {} },
      { name: 5, filters: {} },
      null,
      "text",
      { name: "Bad filter", filters: { severity: "<script>" } },
    ]);
    const views = parseSavedViews(raw);
    expect(views.map((v) => v.name)).toEqual(["Critical open", "Bad filter"]);
    expect(views[0]!.filters).toEqual({ ...EMPTY_FILTERS, severity: "critical", status: "open" });
    expect(views[1]!.filters).toEqual(EMPTY_FILTERS);
  });

  it("caps the number of views", () => {
    const raw = JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ name: `v${i}`, filters: {} })));
    expect(parseSavedViews(raw)).toHaveLength(MAX_SAVED_VIEWS);
  });

  it("upsert replaces by name, remove deletes, round trip is stable", () => {
    let views = upsertView([], "  Mine ", { ...EMPTY_FILTERS, severity: "high" });
    views = upsertView(views, "Mine", { ...EMPTY_FILTERS, severity: "low" });
    expect(views).toHaveLength(1);
    expect(views[0]!.filters.severity).toBe("low");
    expect(upsertView(views, "   ", EMPTY_FILTERS)).toEqual(views);
    expect(parseSavedViews(serializeSavedViews(views))).toEqual(views);
    expect(removeView(views, "Mine")).toEqual([]);
  });
});
