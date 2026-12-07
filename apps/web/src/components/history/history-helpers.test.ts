import type { AuditSummaryDto, FindingSummaryDto } from "@audit/shared";
import { describe, expect, it } from "vitest";
import {
  coverageChips,
  filterAudits,
  groupByProject,
  groupFindingsByModule,
  previousComparable,
  validateAuditPair,
} from "./history-helpers";

// Written, not yet run.
const audit = (id: string, projectId: string, createdAt: string, over: Partial<AuditSummaryDto> = {}): AuditSummaryDto =>
  ({
    id,
    projectId,
    projectName: projectId.toUpperCase(),
    profile: "standard",
    status: "completed",
    createdAt,
    finishedAt: createdAt,
    moduleCounts: { pending: 0, running: 0, completed: 0, not_assessed: 0, not_applicable: 0, error: 0, skipped: 0, cancelled: 0 },
    ...over,
  }) as AuditSummaryDto;

const finding = (id: string, moduleId: string, severity: string, title: string): FindingSummaryDto =>
  ({ id, moduleId, severity, title }) as unknown as FindingSummaryDto;

describe("validateAuditPair", () => {
  const audits = [
    audit("a1", "p1", "2026-01-01T00:00:00Z"),
    audit("a2", "p1", "2026-02-01T00:00:00Z"),
    audit("b1", "p2", "2026-01-15T00:00:00Z"),
  ];
  it("requires both audits", () => {
    expect(validateAuditPair("", "a2", audits)).toMatchObject({ ok: false, problem: "missing_base" });
    expect(validateAuditPair("a1", null, audits)).toMatchObject({ ok: false, problem: "missing_head" });
  });
  it("rejects the same audit twice", () => {
    expect(validateAuditPair("a1", "a1", audits)).toMatchObject({ ok: false, problem: "same_audit" });
  });
  it("rejects audits of different projects", () => {
    expect(validateAuditPair("a1", "b1", audits)).toMatchObject({ ok: false, problem: "different_projects" });
  });
  it("rejects unknown audit ids", () => {
    expect(validateAuditPair("a1", "zzz", audits)).toMatchObject({ ok: false, problem: "unknown_audit" });
  });
  it("swaps so base is always the older audit", () => {
    const r = validateAuditPair("a2", "a1", audits);
    expect(r.ok && r.swapped && r.base.id === "a1" && r.head.id === "a2").toBe(true);
  });
});

describe("groupFindingsByModule", () => {
  it("sorts modules, then severity (critical first), unknown severity last", () => {
    const groups = groupFindingsByModule([
      finding("1", "06", "low", "b"),
      finding("2", "05", "weird", "x"),
      finding("3", "06", "critical", "a"),
      finding("4", "05", "high", "y"),
    ]);
    expect(groups.map((g) => g.moduleId)).toEqual(["05", "06"]);
    expect(groups[0]!.findings.map((f) => f.id)).toEqual(["4", "2"]);
    expect(groups[1]!.findings.map((f) => f.id)).toEqual(["3", "1"]);
  });
  it("returns no groups for an empty list", () => {
    expect(groupFindingsByModule([])).toEqual([]);
  });
});

describe("timeline helpers", () => {
  const audits = [
    audit("a1", "p1", "2026-01-01T00:00:00Z"),
    audit("a2", "p1", "2026-02-01T00:00:00Z", { status: "failed" }),
    audit("a3", "p1", "2026-03-01T00:00:00Z", { profile: "deep" }),
    audit("b1", "p2", "2026-01-15T00:00:00Z"),
  ];
  it("groups per project, newest first", () => {
    const g = groupByProject(audits);
    expect(g.map((x) => x.projectId)).toEqual(["p1", "p2"]);
    expect(g[0]!.audits.map((a) => a.id)).toEqual(["a3", "a2", "a1"]);
  });
  it("previousComparable skips failed audits and other projects", () => {
    expect(previousComparable(audits[2]!, audits)?.id).toBe("a1");
    expect(previousComparable(audits[0]!, audits)).toBeNull();
  });
  it("filters by project, profile and status together", () => {
    expect(filterAudits(audits, { projectId: "p1", profile: "deep", status: "all" }).map((a) => a.id)).toEqual(["a3"]);
    expect(filterAudits(audits, { projectId: "all", profile: "all", status: "failed" }).map((a) => a.id)).toEqual(["a2"]);
  });
  it("coverage chips keep not assessed separate from assessed", () => {
    const chips = coverageChips({ moduleCounts: { pending: 0, running: 0, completed: 2, not_assessed: 1, not_applicable: 0, error: 0, skipped: 0, cancelled: 0 } });
    expect(chips.map((c) => [c.kind, c.count])).toEqual([
      ["assessed", 2],
      ["not_assessed", 1],
    ]);
  });
});
