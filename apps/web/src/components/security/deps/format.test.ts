// Written, not yet run.
import type { DependenciesProjectDto } from "@audit/shared";
import { describe, expect, it } from "vitest";
import {
  bumpLabel,
  bumpNote,
  depsView,
  ecosystemsNeedingLockfile,
  formatAge,
  lockfileHint,
  severityOrder,
  summariseDeps,
  toOutcome,
} from "./format";

function project(over: Partial<DependenciesProjectDto> = {}): DependenciesProjectDto {
  return {
    projectId: "p1",
    projectName: "P",
    auditId: "a1",
    auditFinishedAt: null,
    db: { updatedAt: null, downloadedAt: null, ageDays: 2, level: "fresh" },
    checks: [{ checkId: "dependency_inventory", name: "Inventory", outcome: "passed", reasonCode: null, reason: null }],
    ecosystems: [{ name: "npm", manifests: ["package.json"], lockfiles: ["package-lock.json"], assessed: true, reasonCode: null, packageCount: 3 }],
    inventory: { total: 3, direct: 1, byEcosystem: { npm: 3 } },
    vulnerabilities: { total: 2, bySeverity: { high: 2 }, items: [] },
    upgradePlan: [],
    licenses: { items: [], byCategory: {}, unknownCount: 0, copyleftCount: 0 },
    sbom: { available: false, sizeBytes: null, sha256: null },
    ...over,
  } as DependenciesProjectDto;
}

describe("formatAge", () => {
  it.each([
    [null, "age unknown"],
    [undefined, "age unknown"],
    [Number.NaN, "age unknown"],
    [-1, "age unknown"],
    [0, "updated today"],
    [0.4, "updated today"],
    [1, "1 day old"],
    [3.9, "3 days old"],
    [10, "10 days old"],
  ])("%s -> %s", (input, expected) => {
    expect(formatAge(input as number | null | undefined)).toBe(expected);
  });
});

describe("bumpLabel / bumpNote", () => {
  it("labels each kind and falls back for unknown input", () => {
    expect(bumpLabel("patch")).toBe("Patch");
    expect(bumpLabel("minor")).toBe("Minor");
    expect(bumpLabel("major")).toBe("Major");
    expect(bumpLabel("whatever")).toBe("Unknown size");
  });
  it("warns only for major and unknown", () => {
    expect(bumpNote("major")).toContain("break");
    expect(bumpNote("unknown")).not.toBe("");
    expect(bumpNote("patch")).toBe("");
  });
});

describe("severityOrder", () => {
  it("orders critical first and unknown last", () => {
    const sorted = ["low", "weird", "critical", "info", "high", "medium"].sort((a, b) => severityOrder(a) - severityOrder(b));
    expect(sorted).toEqual(["critical", "high", "medium", "low", "info", "weird"]);
  });
});

describe("toOutcome", () => {
  it("never turns unknown values into passed", () => {
    expect(toOutcome("passed")).toBe("passed");
    expect(toOutcome("nope")).toBe("not_assessed");
    expect(toOutcome(undefined)).toBe("not_assessed");
  });
});

describe("lockfile helpers", () => {
  it("lists only ecosystems lacking a lockfile", () => {
    const p = project({
      ecosystems: [
        { name: "npm", manifests: ["package.json"], lockfiles: [], assessed: false, reasonCode: "no_lockfile", packageCount: 0 },
        { name: "pypi", manifests: [], lockfiles: ["poetry.lock"], assessed: true, reasonCode: null, packageCount: 4 },
      ],
    });
    expect(ecosystemsNeedingLockfile(p)).toEqual(["npm"]);
  });
  it("hints per ecosystem", () => {
    expect(lockfileHint("npm")).toContain("package-lock.json");
    expect(lockfileHint("pypi")).toContain("requirements.txt");
    expect(lockfileHint("go")).toContain("lockfile");
  });
});

describe("depsView", () => {
  it("no audit", () => expect(depsView(project({ auditId: null })).kind).toBe("no_audit"));
  it("ready when assessed", () => expect(depsView(project()).kind).toBe("ready"));
  it("not applicable is not_run", () => {
    const p = project({
      checks: [{ checkId: "dependency_inventory", name: "I", outcome: "not_applicable", reasonCode: "stack_not_applicable", reason: null }],
    });
    expect(depsView(p)).toEqual({ kind: "not_run", outcome: "not_applicable" });
  });
  it("audit without module 05 data is not_run", () => {
    const p = project({
      db: null,
      ecosystems: [],
      inventory: { total: 0, direct: 0, byEcosystem: {} },
      checks: [{ checkId: "dependency_inventory", name: "I", outcome: "not_assessed", reasonCode: "not_selected", reason: null }],
    });
    expect(depsView(p)).toEqual({ kind: "not_run", outcome: "not_assessed" });
  });
});

describe("summariseDeps", () => {
  it("counts only assessed projects and finds the oldest db", () => {
    const s = summariseDeps([
      project(),
      project({ db: { updatedAt: null, downloadedAt: null, ageDays: 9, level: "stale" }, vulnerabilities: { total: 5, bySeverity: {}, items: [] } }),
      project({ ecosystems: [{ name: "npm", manifests: ["package.json"], lockfiles: [], assessed: false, reasonCode: "no_lockfile", packageCount: 0 }] }),
      project({ auditId: null }),
    ]);
    expect(s).toEqual({ assessedProjects: 2, vulnerablePackages: 7, projectsWithoutAudit: 1, totalProjects: 4, oldestDbAgeDays: 9 });
  });
  it("oldest is null when no age is known", () => {
    const s = summariseDeps([project({ db: null })]);
    expect(s.oldestDbAgeDays).toBeNull();
  });
});
