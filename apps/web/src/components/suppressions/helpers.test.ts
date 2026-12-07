import { describe, expect, it } from "vitest";
import {
  baselineResultText,
  buildBaselineBody,
  buildCreateBody,
  categoryView,
  describeSuppression,
  expiryBadge,
  limitList,
  sortSuppressions,
  standardsQuery,
  summariseDiff,
  summariseStandards,
  validatePathGlob,
  validateReason,
  validateRuleId,
  type StandardsCategory,
} from "./helpers";

const NOW = new Date("2026-06-01T12:00:00Z");
const FP = "a".repeat(64);
const PID = "11111111-1111-4111-8111-111111111111";

describe("validateReason", () => {
  it("needs 10 trimmed characters", () => {
    expect(validateReason("short")).not.toBeNull();
    expect(validateReason("   ten chr   ")).not.toBeNull();
    expect(validateReason("long enough reason")).toBeNull();
    expect(validateReason("x".repeat(2001))).not.toBeNull();
  });
});

describe("validatePathGlob", () => {
  it("accepts * and ** patterns", () => {
    for (const g of ["src/legacy/**", "**/*.test.ts", "src/*/old.js", "docs/a b/**"]) expect(validatePathGlob(g)).toBeNull();
  });
  it("refuses traversal, absolute, other glob syntax and overlong input", () => {
    for (const g of ["", "../x", "a/../b", "/etc/**", "src\\x", "src/???", "src/[ab]", "src/{a,b}", "!src/x", "src/***", "a..b"]) {
      expect(validatePathGlob(g), g).not.toBeNull();
    }
    expect(validatePathGlob("a".repeat(201))).not.toBeNull();
    expect(validatePathGlob("a".repeat(200))).toBeNull();
  });
});

describe("validateRuleId", () => {
  it("accepts dotted ids and refuses spaces", () => {
    expect(validateRuleId("javascript.express.security.audit.xss")).toBeNull();
    expect(validateRuleId("bad id")).not.toBeNull();
    expect(validateRuleId("")).not.toBeNull();
  });
});

describe("buildCreateBody", () => {
  it("rule_in_path requires an expiry date", () => {
    const r = buildCreateBody({ projectId: PID, scope: "rule_in_path", ruleId: "r.x", pathGlob: "src/**", reason: "legacy code, tracked in ticket", expiryDate: "" }, NOW);
    expect(r.ok).toBe(false);
  });
  it("rule_in_path sends only its own fields", () => {
    const r = buildCreateBody({ projectId: PID, scope: "rule_in_path", ruleId: " r.x ", pathGlob: "src/**", reason: "legacy code, tracked in ticket", expiryDate: "2026-07-01", fingerprint: FP }, NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body.fingerprint).toBeUndefined();
      expect(r.body.ruleId).toBe("r.x");
      expect(r.body.expiresAt).toBeDefined();
    }
  });
  it("finding scope needs a 64 hex fingerprint; expiry optional but must be future", () => {
    expect(buildCreateBody({ projectId: PID, scope: "finding", fingerprint: "zz", reason: "accepted for now, see ticket", expiryDate: "" }, NOW).ok).toBe(false);
    const ok = buildCreateBody({ projectId: PID, scope: "finding", fingerprint: FP, reason: "accepted for now, see ticket", expiryDate: "" }, NOW);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.body.expiresAt).toBeUndefined();
    expect(buildCreateBody({ projectId: PID, scope: "finding", fingerprint: FP, reason: "accepted for now, see ticket", expiryDate: "2026-05-01" }, NOW).ok).toBe(false);
  });
  it("short reason is refused before anything else", () => {
    const r = buildCreateBody({ projectId: PID, scope: "finding", fingerprint: FP, reason: "no", expiryDate: "" }, NOW);
    expect(r.ok).toBe(false);
  });
});

describe("expiryBadge", () => {
  it("covers expired, soon, active and none", () => {
    expect(expiryBadge({ status: "expired", expiresAt: "2026-05-01T00:00:00Z" }, NOW).tone).toBe("expired");
    expect(expiryBadge({ status: "active", expiresAt: "2026-06-03T12:00:00Z" }, NOW)).toMatchObject({ tone: "soon", label: "Ends in 2 days" });
    expect(expiryBadge({ status: "active", expiresAt: "2026-06-01T20:00:00Z" }, NOW)).toMatchObject({ tone: "soon", label: "Ends within a day" });
    expect(expiryBadge({ status: "active", expiresAt: "2026-09-01T00:00:00Z" }, NOW).tone).toBe("active");
    expect(expiryBadge({ status: "active", expiresAt: null }, NOW)).toEqual({ tone: "none", label: "No end date" });
  });
  it("a stale server status cannot revive an expired date, and the clock can expire an active one", () => {
    expect(expiryBadge({ status: "active", expiresAt: "2026-05-01T00:00:00Z" }, NOW).tone).toBe("expired");
    expect(expiryBadge({ status: "expired", expiresAt: "2027-01-01T00:00:00Z" }, NOW).tone).toBe("expired");
  });
});

describe("sortSuppressions", () => {
  it("active first by soonest end, then expired newest first", () => {
    const l = [
      { id: "e1", status: "expired" as const, expiresAt: "2026-01-01T00:00:00Z" },
      { id: "a2", status: "active" as const, expiresAt: null },
      { id: "a1", status: "active" as const, expiresAt: "2026-07-01T00:00:00Z" },
      { id: "e2", status: "expired" as const, expiresAt: "2026-03-01T00:00:00Z" },
    ];
    expect(sortSuppressions(l).map((x) => x.id)).toEqual(["a1", "a2", "e2", "e1"]);
  });
});

describe("describeSuppression", () => {
  it("never prints a full fingerprint", () => {
    const t = describeSuppression({ scope: "finding", fingerprint: FP, ruleId: null, pathGlob: null, expiresAt: null, status: "active" });
    expect(t).toContain("a".repeat(12));
    expect(t).not.toContain("a".repeat(13));
  });
  it("describes a rule in path", () => {
    expect(describeSuppression({ scope: "rule_in_path", fingerprint: null, ruleId: "r.x", pathGlob: "src/**", expiresAt: null, status: "active" })).toBe(
      "Rule r.x in files matching src/**",
    );
  });
});

describe("baseline", () => {
  it("validates audit id and reason", () => {
    expect(buildBaselineBody("nope", "a long enough reason").ok).toBe(false);
    expect(buildBaselineBody(PID, "short").ok).toBe(false);
    expect(buildBaselineBody(PID, "  baseline before the migration  ")).toEqual({ ok: true, body: { auditId: PID, reason: "baseline before the migration" } });
  });
  it("result text handles zero and one", () => {
    expect(baselineResultText(0)).toMatch(/Nothing changed/);
    expect(baselineResultText(1)).toMatch(/^1 finding was/);
    expect(baselineResultText(5)).toMatch(/^5 findings were/);
  });
});

describe("summariseDiff", () => {
  it("unavailable is not shown as no changes", () => {
    const v = summariseDiff({ available: false, reason: "No file list was recorded for this upload." });
    expect(v.kind).toBe("unavailable");
    expect(v.headline).not.toMatch(/No files changed/);
  });
  it("identical vs changes", () => {
    expect(summariseDiff({ available: true, added: [], removed: [], changed: [], unchangedCount: 4 }).kind).toBe("identical");
    const v = summariseDiff({ available: true, added: ["a"], removed: ["b"], changed: ["c", "d"], unchangedCount: 9 });
    expect(v.headline).toBe("4 files changed since the last upload");
    expect(v.detail).toBe("2 edited, 1 added, 1 removed; 9 unchanged.");
    expect(summariseDiff({ available: true, added: [], removed: [], changed: ["c"], unchangedCount: 0 }).headline).toBe("1 file changed since the last upload");
  });
  it("limitList reports hidden count", () => {
    expect(limitList(["a", "b", "c"], 2)).toEqual({ shown: ["a", "b"], hidden: 1 });
  });
});

describe("standards", () => {
  const cats: StandardsCategory[] = [
    { id: "A01", name: "Broken Access Control", assessment: "assessed", findingCount: 0, reason: null },
    { id: "A02", name: "Cryptographic Failures", assessment: "assessed", findingCount: 3, reason: null },
    { id: "A04", name: "Insecure Design", assessment: "not_assessed", findingCount: 0, reason: null },
  ];
  it("assessed with zero findings never says passed or secure", () => {
    const v = categoryView(cats[0]!);
    expect(v.resultText).toBe("No issues found in assessed scope");
    expect(`${v.statusLabel} ${v.resultText}`.toLowerCase()).not.toMatch(/passed|secure|compliant/);
  });
  it("not assessed has a default reason and is not assessed", () => {
    const v = categoryView(cats[2]!);
    expect(v.assessed).toBe(false);
    expect(v.resultText.length).toBeGreaterThan(10);
  });
  it("summary counts", () => {
    expect(summariseStandards(cats)).toBe("2 of 3 categories are looked at by at least one check we run. 1 is not assessed.");
    expect(categoryView(cats[1]!).resultText).toBe("3 findings in assessed scope");
  });
  it("query encodes", () => {
    expect(standardsQuery("owasp_top10_2021", null)).toBe("standard=owasp_top10_2021");
    expect(standardsQuery("owasp_api_top10_2023", PID)).toBe(`standard=owasp_api_top10_2023&projectId=${PID}`);
  });
});
