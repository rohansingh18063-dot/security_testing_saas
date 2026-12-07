import type { T2ModuleScopeProjectDto, T2TestInventoryDto } from "@audit/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OutcomeBadge } from "../OutcomeBadge";
import { TestInventory } from "./TestInventory";
import { aiNote, coverageLine, coverageText, EXECUTION_TEXT, t2Body, t2Outcome, t2ReasonText } from "./view";

const project = (over: Partial<T2ModuleScopeProjectDto> = {}): T2ModuleScopeProjectDto => ({
  projectId: "p1",
  projectName: "P",
  auditId: "a1",
  auditFinishedAt: "2026-01-01T00:00:00Z",
  checks: [
    { checkId: "c1", name: "Rules", outcome: "passed", reasonCode: null, reason: null, mandatory: true },
  ],
  languagesAssessed: ["typescript"],
  unassessedLanguages: [],
  hypothesisCount: 0,
  scopeStatement: "scope",
  aiHints: [],
  aiStatus: "disabled",
  testInventory: null,
  ...over,
});

const inventory = (over: Partial<T2TestInventoryDto> = {}): T2TestInventoryDto => ({
  approximate: true,
  truncated: false,
  testFiles: 3,
  testFilesAnalysed: 3,
  sourceFiles: 10,
  testCases: 12,
  suites: 4,
  skipped: 2,
  focused: 1,
  todo: 0,
  expectedFailures: 0,
  worstFiles: [{ path: "a.test.ts", skipped: 2, focused: 1 }],
  testsExecuted: false,
  coverage: { status: "none_found" },
  ...over,
});

describe("t2Outcome", () => {
  it("maps unknown or missing to not_assessed, never passed", () => {
    expect(t2Outcome(undefined)).toBe("not_assessed");
    expect(t2Outcome({ outcome: "bogus" })).toBe("not_assessed");
    expect(t2Outcome({ outcome: null })).toBe("not_assessed");
  });
  it("keeps all five states distinct", () => {
    const all = ["passed", "failed", "not_assessed", "not_applicable", "error"] as const;
    expect(new Set(all.map((o) => t2Outcome({ outcome: o }))).size).toBe(5);
    expect(new Set(all.map((o) => renderToStaticMarkup(<OutcomeBadge outcome={o} />))).size).toBe(5);
  });
});

describe("t2Body", () => {
  it("no audit is its own state", () => {
    expect(t2Body(project({ auditId: null }), ["c1"], 0).kind).toBe("no_audit");
  });
  it("passed with zero findings is clean", () => {
    expect(t2Body(project(), ["c1"], 0).kind).toBe("clean");
  });
  it("passed but findings listed shows findings, not clean", () => {
    expect(t2Body(project(), ["c1"], 2)).toEqual({ kind: "findings", count: 2 });
  });
  it("not_assessed and error are never clean", () => {
    const na = project({ checks: [{ checkId: "c1", name: "n", outcome: "not_assessed", reasonCode: null, reason: null, mandatory: true }] });
    const er = project({ checks: [{ checkId: "c1", name: "n", outcome: "error", reasonCode: null, reason: null, mandatory: true }] });
    expect(t2Body(na, ["c1"], 0)).toEqual({ kind: "not_checked", outcome: "not_assessed" });
    expect(t2Body(er, ["c1"], 0)).toEqual({ kind: "not_checked", outcome: "error" });
  });
  it("a missing check is not assessed", () => {
    expect(t2Body(project({ checks: [] }), ["c1"], 0).kind).toBe("not_checked");
  });
  it("one passed and one not assessed check is not clean", () => {
    const p = project({
      checks: [
        { checkId: "c1", name: "a", outcome: "passed", reasonCode: null, reason: null, mandatory: true },
        { checkId: "c2", name: "b", outcome: "not_assessed", reasonCode: null, reason: null, mandatory: true },
      ],
    });
    expect(t2Body(p, ["c1", "c2"], 0).kind).toBe("not_checked");
  });
  it("not_applicable stays separate", () => {
    const p = project({ checks: [{ checkId: "c1", name: "n", outcome: "not_applicable", reasonCode: null, reason: null, mandatory: true }] });
    expect(t2Body(p, ["c1"], 0).kind).toBe("not_applicable");
  });
  it("failed with no list shows findings state", () => {
    const p = project({ checks: [{ checkId: "c1", name: "n", outcome: "failed", reasonCode: null, reason: null, mandatory: true }] });
    expect(t2Body(p, ["c1"], null).kind).toBe("findings");
  });
});

describe("text helpers", () => {
  it("coverage line names unassessed languages and never says secure", () => {
    const t = coverageLine(project({ unassessedLanguages: ["go"] }));
    expect(t).toContain("go");
    expect(t.toLowerCase()).not.toContain("secure");
    expect(coverageLine(project({ auditId: null }))).toContain("nothing was assessed");
  });
  it("reason text prefers server text", () => {
    expect(t2ReasonText({ reason: "x", reasonCode: "no_audit_yet" })).toBe("x");
    expect(t2ReasonText({ reason: null, reasonCode: "no_audit_yet" })).toContain("No finished audit");
    expect(t2ReasonText(undefined)).toBe("");
  });
  it("AI note: on, off, failed, unknown are distinct and say AI never changes results", () => {
    const states = (["ok", "disabled", "failed", "unknown"] as const).map((s) => aiNote(s));
    expect(new Set(states.map((s) => s.state)).size).toBe(4);
    expect(states[0]!.text).toContain("never change severity");
    expect(states[1]!.text).toContain("off");
  });
});

describe("TestInventory", () => {
  it("shows an honest empty state when there is no inventory", () => {
    const html = renderToStaticMarkup(<TestInventory inventory={null} assessed />);
    expect(html).toContain("not assessed");
    expect(html).not.toContain("Passed");
  });
  it("no audit state differs from no inventory state", () => {
    expect(renderToStaticMarkup(<TestInventory inventory={null} assessed={false} />)).not.toEqual(
      renderToStaticMarkup(<TestInventory inventory={null} assessed />),
    );
  });
  it("execution and absent coverage show Not run", () => {
    const html = renderToStaticMarkup(<TestInventory inventory={inventory()} assessed />);
    expect(EXECUTION_TEXT).toBe("Not run");
    expect(html).toContain("Not run");
    expect(html).toContain("a.test.ts");
    expect(html).toContain("approximate");
  });
  it("imported coverage is labelled as reported, not measured", () => {
    const t = coverageText({ status: "imported", format: "lcov", file: "lcov.info", linePct: 80, branchPct: null, verified: false, source: "committed_report" });
    expect(t).toContain("Not measured or verified");
    expect(t).toContain("80%");
  });
  it("unparseable coverage shows no figure", () => {
    const t = coverageText({ status: "unparseable", format: "lcov", file: "x", reason: "bad" });
    expect(t).not.toMatch(/\d+%/);
  });
});
