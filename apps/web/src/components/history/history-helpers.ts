// Pure helpers for the history timeline and the compare screen. No React, safe in unit tests.

import type { AuditProfile, AuditStatus, AuditSummaryDto, FindingSummaryDto } from "@audit/shared";

export interface AuditFilters {
  projectId: string; // "all" or a project id
  profile: AuditProfile | "all";
  status: AuditStatus | "all";
}

export function filterAudits(audits: readonly AuditSummaryDto[], f: AuditFilters): AuditSummaryDto[] {
  return audits.filter(
    (a) =>
      (f.projectId === "all" || a.projectId === f.projectId) &&
      (f.profile === "all" || a.profile === f.profile) &&
      (f.status === "all" || a.status === f.status),
  );
}

export interface ProjectTimeline {
  projectId: string;
  projectName: string;
  /** Newest first. */
  audits: AuditSummaryDto[];
}

const byNewest = (a: AuditSummaryDto, b: AuditSummaryDto) => Date.parse(b.createdAt) - Date.parse(a.createdAt);

/** Groups audits per project (projects A-Z, audits newest first). */
export function groupByProject(audits: readonly AuditSummaryDto[]): ProjectTimeline[] {
  const map = new Map<string, ProjectTimeline>();
  for (const a of audits) {
    const g = map.get(a.projectId) ?? { projectId: a.projectId, projectName: a.projectName, audits: [] };
    g.audits.push(a);
    map.set(a.projectId, g);
  }
  const groups = [...map.values()];
  for (const g of groups) g.audits.sort(byNewest);
  return groups.sort((x, y) => x.projectName.localeCompare(y.projectName));
}

/** Audits that finished with results worth comparing (completed or partial). */
export function isComparable(a: Pick<AuditSummaryDto, "status">): boolean {
  return a.status === "completed" || a.status === "completed_partial";
}

/** The comparable audit that came right before `audit` in the same project, or null. */
export function previousComparable(audit: AuditSummaryDto, all: readonly AuditSummaryDto[]): AuditSummaryDto | null {
  const t = Date.parse(audit.createdAt);
  const earlier = all
    .filter((a) => a.projectId === audit.projectId && a.id !== audit.id && isComparable(a) && Date.parse(a.createdAt) < t)
    .sort(byNewest);
  return earlier[0] ?? null;
}

export interface CoverageChip {
  key: string;
  label: string;
  count: number;
  /** "assessed" is the only chip that means checked; the others are explicitly not checked. */
  kind: "assessed" | "not_assessed" | "error" | "other";
}

/** One chip per non-empty module status. Not assessed and error are never folded into assessed. */
export function coverageChips(a: Pick<AuditSummaryDto, "moduleCounts">): CoverageChip[] {
  const c: Partial<Record<string, number>> = a.moduleCounts;
  const defs: [string, string, CoverageChip["kind"]][] = [
    ["completed", "Assessed", "assessed"],
    ["not_assessed", "Not assessed", "not_assessed"],
    ["error", "Error", "error"],
    ["skipped", "Skipped", "other"],
    ["cancelled", "Cancelled", "other"],
    ["running", "Running", "other"],
    ["queued", "Queued", "other"],
  ];
  const chips: CoverageChip[] = [];
  for (const [key, label, kind] of defs) {
    const count = c[key] ?? 0;
    if (count > 0) chips.push({ key, label, count, kind });
  }
  return chips;
}

// ---- Compare picker validation ----

export type PairProblem = "missing_base" | "missing_head" | "same_audit" | "unknown_audit" | "different_projects";

export type PairValidation =
  | { ok: true; base: AuditSummaryDto; head: AuditSummaryDto; swapped: boolean }
  | { ok: false; problem: PairProblem; message: string };

const PAIR_MESSAGES: Record<PairProblem, string> = {
  missing_base: "Pick the earlier audit to compare from.",
  missing_head: "Pick the later audit to compare to.",
  same_audit: "Pick two different audits. An audit compared with itself has no changes.",
  unknown_audit: "One of the selected audits is not in your list. Pick it again.",
  different_projects: "Both audits must belong to the same project. Findings are tracked per project.",
};

/**
 * Checks a base/head pair before calling the API. When the base is newer than the head the pair is
 * swapped (swapped = true) so "new" and "resolved" always read in time order.
 */
export function validateAuditPair(
  baseId: string | null | undefined,
  headId: string | null | undefined,
  audits: readonly AuditSummaryDto[],
): PairValidation {
  const fail = (problem: PairProblem): PairValidation => ({ ok: false, problem, message: PAIR_MESSAGES[problem] });
  if (!baseId) return fail("missing_base");
  if (!headId) return fail("missing_head");
  if (baseId === headId) return fail("same_audit");
  const base = audits.find((a) => a.id === baseId);
  const head = audits.find((a) => a.id === headId);
  if (!base || !head) return fail("unknown_audit");
  if (base.projectId !== head.projectId) return fail("different_projects");
  if (Date.parse(base.createdAt) > Date.parse(head.createdAt)) return { ok: true, base: head, head: base, swapped: true };
  return { ok: true, base, head, swapped: false };
}

// ---- Compare list grouping ----

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };

export interface FindingGroup {
  moduleId: string;
  findings: FindingSummaryDto[];
}

/**
 * Groups findings by module (module ids sorted), most severe first inside a group, then by title.
 * Unknown severities sort last, never as "low".
 */
export function groupFindingsByModule(findings: readonly FindingSummaryDto[]): FindingGroup[] {
  const map = new Map<string, FindingSummaryDto[]>();
  for (const f of findings) {
    const list = map.get(f.moduleId) ?? [];
    list.push(f);
    map.set(f.moduleId, list);
  }
  const rank = (s: string) => SEVERITY_RANK[s] ?? -1;
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([moduleId, list]) => ({
      moduleId,
      findings: [...list].sort((a, b) => rank(b.severity) - rank(a.severity) || a.title.localeCompare(b.title)),
    }));
}

/** Plain-language one-liner for the summary counts. */
export function compareHeadline(c: { newCount: number; resolvedCount: number; regressedCount: number }): string {
  const parts = [
    `${c.newCount} new`,
    `${c.resolvedCount} resolved`,
    `${c.regressedCount} came back`,
  ];
  return parts.join(", ");
}
