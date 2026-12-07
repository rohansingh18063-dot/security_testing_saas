// Written, not yet run.
import { MASK_FIXED, type SecretsCheckDto, type SecretsProjectDto } from "@audit/shared";
import { describe, expect, it } from "vitest";
import { checkOutcome, checkReasonText, safeEvidence, secretsView, summariseSecrets } from "./outcome-from-check";

const check = (checkId: SecretsCheckDto["checkId"], outcome: SecretsCheckDto["outcome"]): SecretsCheckDto => ({
  checkId,
  name: checkId,
  outcome,
  reasonCode: null,
  reason: null,
});

function project(over: Partial<SecretsProjectDto> & { files?: SecretsCheckDto["outcome"] }): SecretsProjectDto {
  return {
    projectId: "p1",
    projectName: "P",
    auditId: "a1",
    auditFinishedAt: null,
    checks: [check("secrets_in_files", over.files ?? "passed"), check("secrets_in_git_history", "not_assessed")],
    findings: [],
    summary: { total: 0, bySeverity: {} },
    ...over,
  };
}

describe("checkOutcome", () => {
  it("never turns unknown or missing outcomes into passed", () => {
    expect(checkOutcome({ outcome: "weird" })).toBe("not_assessed");
    expect(checkOutcome(undefined)).toBe("not_assessed");
    expect(checkOutcome({ outcome: "passed" })).toBe("passed");
  });
});

describe("checkReasonText", () => {
  it("prefers server text, then known code, else empty", () => {
    expect(checkReasonText({ reason: "x", reasonCode: "no_audit_yet" })).toBe("x");
    expect(checkReasonText({ reason: null, reasonCode: "no_audit_yet" })).toContain("No audit");
    expect(checkReasonText({ reason: null, reasonCode: "unknown" })).toBe("");
  });
});

describe("secretsView", () => {
  it("no audit", () => expect(secretsView(project({ auditId: null })).kind).toBe("no_audit"));
  it("clean only when passed with zero findings", () => expect(secretsView(project({})).kind).toBe("clean"));
  it("not assessed stays not_checked", () => {
    expect(secretsView(project({ files: "not_assessed" }))).toEqual({ kind: "not_checked", outcome: "not_assessed" });
    expect(secretsView(project({ files: "error" })).kind).toBe("not_checked");
  });
  it("failed is findings", () => {
    expect(secretsView(project({ files: "failed", summary: { total: 2, bySeverity: {} } }))).toEqual({ kind: "findings", count: 2 });
  });
});

describe("summariseSecrets", () => {
  it("counts only real verdicts and projects without audit", () => {
    const s = summariseSecrets([
      project({}),
      project({ files: "failed", summary: { total: 3, bySeverity: {} } }),
      project({ files: "not_assessed" }),
      project({ auditId: null }),
    ]);
    expect(s).toEqual({ assessedProjects: 2, totalFindings: 3, projectsWithoutAudit: 1, totalProjects: 4 });
  });
});

describe("safeEvidence", () => {
  it("passes valid masks and replaces everything else", () => {
    expect(safeEvidence(`ghp_${MASK_FIXED}`)).toBe(`ghp_${MASK_FIXED}`);
    expect(safeEvidence("hunter2hunter2hunter2")).toBe(MASK_FIXED);
    expect(safeEvidence(null)).toBe(MASK_FIXED);
  });
});
