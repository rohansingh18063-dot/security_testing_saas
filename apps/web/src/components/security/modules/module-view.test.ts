// Written, not yet run.
import type { FindingDto, SecurityModuleProjectDto } from "@audit/shared";
import { describe, expect, it } from "vitest";
import {
  formatLocation,
  groupByInfraKind,
  groupByOwasp,
  infraKindOf,
  moduleBody,
  moduleCheckOutcome,
  moduleReasonText,
  severityCounts,
  sortFindings,
} from "./module-view";

const finding = (over: Partial<FindingDto> = {}): FindingDto => ({
  id: "f1",
  auditId: "a1",
  moduleId: "01",
  ruleId: "rule",
  title: "t",
  severity: "medium",
  confidence: "likely",
  filePath: "src/a.ts",
  line: 3,
  evidenceMasked: null,
  cwe: [],
  detectedAt: "2026-01-01T00:00:00Z",
  ...over,
});

const project = (over: Partial<SecurityModuleProjectDto> = {}): SecurityModuleProjectDto => ({
  projectId: "p",
  projectName: "P",
  auditId: "a1",
  auditFinishedAt: null,
  checks: [],
  findings: [],
  groups: [],
  summary: { total: 0, bySeverity: {} },
  ...over,
});

describe("moduleCheckOutcome", () => {
  it("never turns unknown values into passed", () => {
    expect(moduleCheckOutcome(undefined)).toBe("not_assessed");
    expect(moduleCheckOutcome({ outcome: "ok" })).toBe("not_assessed");
    expect(moduleCheckOutcome({ outcome: "passed" })).toBe("passed");
  });
});

describe("moduleReasonText", () => {
  it("prefers server text, then known code, else empty", () => {
    expect(moduleReasonText({ reason: "Because", reasonCode: "no_audit_yet" })).toBe("Because");
    expect(moduleReasonText({ reason: null, reasonCode: "no_audit_yet" })).toMatch(/No finished audit/);
    expect(moduleReasonText({ reason: null, reasonCode: "weird" })).toBe("");
    expect(moduleReasonText(undefined)).toBe("");
  });
});

describe("moduleBody", () => {
  const id = "appsec_static_rules";
  const check = (outcome: string) => [{ checkId: id, name: "n", outcome: outcome as never, reasonCode: null, reason: null }];
  it("no audit", () => expect(moduleBody(project({ auditId: null }), id)).toEqual({ kind: "no_audit" }));
  it("clean only when passed", () => {
    expect(moduleBody(project({ checks: check("passed") }), id).kind).toBe("clean");
    expect(moduleBody(project({ checks: [] }), id).kind).toBe("not_checked");
    expect(moduleBody(project({ checks: check("error") }), id)).toEqual({ kind: "not_checked", outcome: "error" });
  });
  it("not applicable is its own state", () => {
    expect(moduleBody(project({ checks: check("not_applicable") }), id).kind).toBe("not_applicable");
  });
  it("findings win over a passed check", () => {
    const b = moduleBody(project({ checks: check("passed"), findings: [finding()], summary: { total: 4, bySeverity: {} } }), id);
    expect(b).toEqual({ kind: "findings", count: 4 });
  });
});

describe("sortFindings", () => {
  it("orders by severity, then file, then line; unknown last", () => {
    const rows = sortFindings([
      finding({ id: "1", severity: "low" }),
      finding({ id: "2", severity: "critical", filePath: "b.ts" }),
      finding({ id: "3", severity: "critical", filePath: "a.ts", line: 9 }),
      finding({ id: "4", severity: "bogus" as never }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["3", "2", "1", "4"]);
  });
});

describe("groupByOwasp", () => {
  it("groups by category, unmapped last", () => {
    const groups = groupByOwasp([
      finding({ id: "1", cwe: ["CWE-79"] }),
      finding({ id: "2", cwe: [] }),
      finding({ id: "3", cwe: ["CWE-79"] }),
      finding({ id: "4", cwe: ["CWE-22"] }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["A01", "A03", "none"]);
    expect(groups[1]!.findings).toHaveLength(2);
    expect(groups[1]!.label).toBe("A03:2021 Injection");
  });
});

describe("infraKindOf / groupByInfraKind", () => {
  it("recognises kinds from file names", () => {
    expect(infraKindOf({ filePath: "svc/Dockerfile", ruleId: "DS002" })).toBe("Dockerfile");
    expect(infraKindOf({ filePath: "docker-compose.prod.yml", ruleId: "x" })).toBe("Docker Compose");
    expect(infraKindOf({ filePath: "infra/main.tf", ruleId: "x" })).toBe("Terraform");
    expect(infraKindOf({ filePath: ".github/workflows/ci.yml", ruleId: "x" })).toBe("CI");
    expect(infraKindOf({ filePath: "deploy/app.yaml", ruleId: "KSV012" })).toBe("Kubernetes");
    expect(infraKindOf({ filePath: null, ruleId: "x" })).toBe("Other");
  });
  it("uses a fixed group order", () => {
    const g = groupByInfraKind([
      finding({ id: "1", filePath: "a.tf" }),
      finding({ id: "2", filePath: "Dockerfile" }),
      finding({ id: "3", filePath: "readme.md" }),
    ]);
    expect(g.map((x) => x.key)).toEqual(["Dockerfile", "Terraform", "Other"]);
  });
});

describe("formatLocation / severityCounts", () => {
  it("formats", () => {
    expect(formatLocation({ filePath: "a.ts", line: 2 })).toBe("a.ts:2");
    expect(formatLocation({ filePath: "a.ts", line: null })).toBe("a.ts");
    expect(formatLocation({ filePath: null, line: 2 })).toBe("Unknown file");
    expect(severityCounts({ low: 1, critical: 2, high: 0 })).toEqual([
      { severity: "critical", count: 2 },
      { severity: "low", count: 1 },
    ]);
  });
});
