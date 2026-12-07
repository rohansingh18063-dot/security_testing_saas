// Pure helpers for the Dependencies screens (no React; unit-tested).
// Rule everywhere: unknown or missing data is shown as unknown, never as fine.

import type { DependenciesProjectDto } from "@audit/shared";
import type { Outcome } from "../../OutcomeBadge";

/** "3 days old", "today", "1 day old"; null/invalid -> "age unknown". */
export function formatAge(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days) || days < 0) return "age unknown";
  const d = Math.floor(days);
  if (d === 0) return "updated today";
  return `${d} ${d === 1 ? "day" : "days"} old`;
}

export type BumpKind = "major" | "minor" | "patch" | "unknown";

/** Plain-language label for the upgrade size chip. */
export function bumpLabel(bump: string): string {
  switch (bump) {
    case "patch":
      return "Patch";
    case "minor":
      return "Minor";
    case "major":
      return "Major";
    default:
      return "Unknown size";
  }
}

/** Why the chip matters; only major upgrades carry a warning. */
export function bumpNote(bump: string): string {
  if (bump === "major") return "Major upgrades may break things. Read the release notes and test first.";
  if (bump === "unknown") return "We could not tell how big this upgrade is. Test it first.";
  return "";
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

/** Lower number = more severe. Unknown severities sort last. */
export function severityOrder(severity: string): number {
  return SEVERITY_RANK[severity] ?? 9;
}

export const SEVERITY_KEYS = ["critical", "high", "medium", "low", "info"] as const;

/** Only the five known outcomes pass through; anything else is "not assessed". */
export function toOutcome(o: unknown): Outcome {
  return o === "passed" || o === "failed" || o === "not_assessed" || o === "not_applicable" || o === "error"
    ? o
    : "not_assessed";
}

/** Ecosystems that need a lockfile before we can assess them. */
export function ecosystemsNeedingLockfile(p: Pick<DependenciesProjectDto, "ecosystems">): string[] {
  return p.ecosystems.filter((e) => !e.assessed && e.reasonCode === "no_lockfile").map((e) => e.name);
}

/** Lockfile name to ask for, per ecosystem. */
export function lockfileHint(ecosystem: string): string {
  if (ecosystem === "npm") return "package-lock.json (or yarn.lock / pnpm-lock.yaml)";
  if (ecosystem === "pypi") return "requirements.txt with exact versions (or Pipfile.lock / poetry.lock)";
  return "a lockfile with exact versions";
}

export type DepsView =
  | { kind: "no_audit" }
  | { kind: "not_run"; outcome: Outcome }
  | { kind: "ready" };

/**
 * Which body the page shows for one project. A project with an audit but no
 * module-05 data (outcome not_assessed with no ecosystems and no db) is "not_run".
 */
export function depsView(p: DependenciesProjectDto): DepsView {
  if (p.auditId === null) return { kind: "no_audit" };
  const inv = p.checks.find((c) => c.checkId === "dependency_inventory");
  const o = toOutcome(inv?.outcome);
  if (o === "not_applicable") return { kind: "not_run", outcome: o };
  if (o === "error" && p.inventory.total === 0) return { kind: "not_run", outcome: o };
  if (p.db === null && p.ecosystems.length === 0 && o !== "passed") return { kind: "not_run", outcome: o };
  return { kind: "ready" };
}

export interface DepsHubSummary {
  /** Projects with at least one assessed ecosystem in their latest audit. */
  assessedProjects: number;
  vulnerablePackages: number;
  projectsWithoutAudit: number;
  totalProjects: number;
  /** Age in days of the oldest database among assessed projects; null when none known. */
  oldestDbAgeDays: number | null;
}

export function summariseDeps(projects: readonly DependenciesProjectDto[]): DepsHubSummary {
  let assessedProjects = 0;
  let vulnerablePackages = 0;
  let projectsWithoutAudit = 0;
  let oldest: number | null = null;
  for (const p of projects) {
    if (p.auditId === null) {
      projectsWithoutAudit += 1;
      continue;
    }
    if (p.ecosystems.some((e) => e.assessed)) {
      assessedProjects += 1;
      vulnerablePackages += p.vulnerabilities.total;
      const age = p.db?.ageDays;
      if (typeof age === "number" && (oldest === null || age > oldest)) oldest = age;
    }
  }
  return { assessedProjects, vulnerablePackages, projectsWithoutAudit, totalProjects: projects.length, oldestDbAgeDays: oldest };
}
