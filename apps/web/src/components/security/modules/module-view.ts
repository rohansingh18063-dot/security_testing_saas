// Pure helpers for the AppSec (module 01) and Infrastructure (module 13) pages. No React; unit-tested.
// Rule everywhere: anything unknown or missing becomes "not assessed", never "passed".

import { standardsForCwe, type FindingDto, type ModuleCheckDto, type SecurityModuleProjectDto } from "@audit/shared";
import type { Outcome } from "../../OutcomeBadge";

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Unknown outcome strings fall back to not_assessed so a bad value can never read as passed. */
export function moduleCheckOutcome(check: { outcome: unknown } | undefined): Outcome {
  const o = check?.outcome;
  return typeof o === "string" && (OUTCOMES as readonly string[]).includes(o) ? (o as Outcome) : "not_assessed";
}

const REASON_TEXT: Record<string, string> = {
  no_audit_yet: "No finished audit has run this check for this project yet.",
  not_selected: "This module was not selected for the latest audit.",
  module_not_implemented: "The scanner for this module was not available for this audit.",
  scanner_error: "The scanner could not finish. No result is claimed.",
  stack_not_applicable: "This check does not apply to the files in this project.",
  not_applicable: "This check does not apply to the files in this project.",
};

/** Reason shown next to a badge: server text first, then a known code, else empty. */
export function moduleReasonText(check: Pick<ModuleCheckDto, "reason" | "reasonCode"> | undefined): string {
  if (!check) return "";
  if (check.reason) return check.reason;
  if (check.reasonCode && REASON_TEXT[check.reasonCode]) return REASON_TEXT[check.reasonCode] as string;
  return "";
}

export type ModuleBody =
  | { kind: "no_audit" }
  | { kind: "not_checked"; outcome: Outcome }
  | { kind: "not_applicable" }
  | { kind: "clean" }
  | { kind: "findings"; count: number };

/** Which body a page shows for one project, from the one check this module owns. */
export function moduleBody(p: SecurityModuleProjectDto, checkId: string): ModuleBody {
  if (p.auditId === null) return { kind: "no_audit" };
  const outcome = moduleCheckOutcome(p.checks.find((c) => c.checkId === checkId));
  if (p.findings.length > 0 || outcome === "failed") {
    return { kind: "findings", count: Math.max(p.findings.length, p.summary.total) };
  }
  if (outcome === "passed") return { kind: "clean" };
  if (outcome === "not_applicable") return { kind: "not_applicable" };
  return { kind: "not_checked", outcome };
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

/** Most severe first, then by file and line. Unknown severities sort last. */
export function sortFindings<T extends Pick<FindingDto, "severity" | "filePath" | "line">>(findings: readonly T[]): T[] {
  return [...findings].sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      (a.filePath ?? "").localeCompare(b.filePath ?? "") ||
      (a.line ?? 0) - (b.line ?? 0),
  );
}

export interface FindingGroup {
  key: string;
  label: string;
  findings: FindingDto[];
}

export const OWASP_NONE_KEY = "none";
export const OWASP_NONE_LABEL = "Not mapped to an OWASP Top 10 category";

/** OWASP Top 10 (2021) category of a finding from its CWE ids; the first mapped category wins. */
export function owaspGroupOf(f: Pick<FindingDto, "cwe">): { key: string; label: string } {
  const first = standardsForCwe(f.cwe ?? []).owaspTop10[0];
  // Labels look like 'A03:2021 Injection'; the key is the 'A03' prefix.
  if (!first) return { key: OWASP_NONE_KEY, label: OWASP_NONE_LABEL };
  return { key: first.slice(0, 3), label: first };
}

/** Group by OWASP category: categories in id order, the unmapped group last. */
export function groupByOwasp(findings: readonly FindingDto[]): FindingGroup[] {
  return buildGroups(findings, owaspGroupOf, (a, b) => {
    if (a === OWASP_NONE_KEY) return 1;
    if (b === OWASP_NONE_KEY) return -1;
    return a.localeCompare(b);
  });
}

export type InfraKind = "Dockerfile" | "Docker Compose" | "Kubernetes" | "Terraform" | "CI" | "Other";
const INFRA_ORDER: readonly InfraKind[] = ["Dockerfile", "Docker Compose", "Kubernetes", "Terraform", "CI", "Other"];

/**
 * Resource kind of an infrastructure finding, from its file name first, then its rule id.
 * Uncertain: Kubernetes manifests are plain YAML, so they are recognised by a rule id starting with
 * 'KSV' (Trivy's Kubernetes ids, as far as we know) or a k8s-like directory name; otherwise "Other".
 */
export function infraKindOf(f: Pick<FindingDto, "filePath" | "ruleId">): InfraKind {
  const path = (f.filePath ?? "").replace(/\\/g, "/").toLowerCase();
  const base = path.split("/").pop() ?? "";
  if (/^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(base)) return "Docker Compose";
  if (base === "dockerfile" || base.startsWith("dockerfile.") || base.endsWith(".dockerfile")) return "Dockerfile";
  if (base.endsWith(".tf") || base.endsWith(".tf.json") || base.endsWith(".tfvars")) return "Terraform";
  if (
    path.startsWith(".github/workflows/") ||
    path.includes("/.github/workflows/") ||
    base === ".gitlab-ci.yml" ||
    base === "jenkinsfile" ||
    path.startsWith(".circleci/") ||
    path.includes("/.circleci/")
  ) {
    return "CI";
  }
  if (/^ksv/i.test(f.ruleId)) return "Kubernetes";
  if (/\.ya?ml$/.test(base) && /(^|\/)(k8s|kubernetes|manifests|helm|charts|deploy)(\/|$)/.test(path)) return "Kubernetes";
  return "Other";
}

/** Group by resource kind in a fixed order; empty kinds are left out. */
export function groupByInfraKind(findings: readonly FindingDto[]): FindingGroup[] {
  return buildGroups(
    findings,
    (f) => {
      const k = infraKindOf(f);
      return { key: k, label: k };
    },
    (a, b) => INFRA_ORDER.indexOf(a as InfraKind) - INFRA_ORDER.indexOf(b as InfraKind),
  );
}

function buildGroups(
  findings: readonly FindingDto[],
  keyOf: (f: FindingDto) => { key: string; label: string },
  cmp: (a: string, b: string) => number,
): FindingGroup[] {
  const map = new Map<string, FindingGroup>();
  for (const f of findings) {
    const { key, label } = keyOf(f);
    const g = map.get(key) ?? { key, label, findings: [] };
    g.findings.push(f);
    map.set(key, g);
  }
  return [...map.values()]
    .sort((a, b) => cmp(a.key, b.key))
    .map((g) => ({ ...g, findings: sortFindings(g.findings) }));
}

/** "path:line", or "Unknown file" when the scanner gave no location. */
export function formatLocation(f: Pick<FindingDto, "filePath" | "line">): string {
  if (!f.filePath) return "Unknown file";
  return f.line !== null && f.line !== undefined ? `${f.filePath}:${f.line}` : f.filePath;
}

/** Severity counts in display order, zero counts left out. Unknown keys are kept after the known ones. */
export function severityCounts(bySeverity: Record<string, number>): { severity: string; count: number }[] {
  return Object.entries(bySeverity)
    .filter(([, n]) => n > 0)
    .map(([severity, count]) => ({ severity, count }))
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));
}
