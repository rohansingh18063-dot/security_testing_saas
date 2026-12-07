// Pure mapping helpers for the Secrets screens (no React; unit-tested).
// Rule everywhere: anything unknown or missing becomes "not assessed", never "passed".

import { isMaskedSnippet, MASK_FIXED, type SecretsProjectDto } from "@audit/shared";
import type { Outcome } from "../OutcomeBadge";

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Fixed wording required by the product: git history is outside a ZIP upload. */
export const GIT_HISTORY_TEXT =
  "ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it";

/** Unknown outcome strings fall back to not_assessed so a bad value can never read as passed. */
export function checkOutcome(check: { outcome: unknown } | undefined): Outcome {
  const o = check?.outcome;
  return typeof o === "string" && (OUTCOMES as readonly string[]).includes(o) ? (o as Outcome) : "not_assessed";
}

const REASON_TEXT: Record<string, string> = {
  no_audit_yet: "No audit has run the Secrets check for this project yet.",
  not_selected: "Secrets was not selected for the latest audit.",
  module_not_implemented: "The Secrets scanner was not available for this audit.",
  scanner_error: "The scanner could not finish. No result is claimed.",
  no_git_history_in_upload: GIT_HISTORY_TEXT,
  stack_not_applicable: "This check does not apply to the detected stack.",
};

/** Reason shown next to a badge: server text first, then a known code, else empty. */
export function checkReasonText(check: { reason: string | null; reasonCode: string | null } | undefined): string {
  if (!check) return "";
  if (check.reason) return check.reason;
  if (check.reasonCode && REASON_TEXT[check.reasonCode]) return REASON_TEXT[check.reasonCode] as string;
  return "";
}

export type SecretsView =
  | { kind: "no_audit" }
  | { kind: "not_checked"; outcome: Outcome }
  | { kind: "clean" }
  | { kind: "findings"; count: number };

/** Which body the Secrets page shows for one project. */
export function secretsView(p: SecretsProjectDto): SecretsView {
  if (p.auditId === null) return { kind: "no_audit" };
  const files = p.checks.find((c) => c.checkId === "secrets_in_files");
  const outcome = checkOutcome(files);
  if (p.findings.length > 0 || outcome === "failed") return { kind: "findings", count: Math.max(p.findings.length, p.summary.total) };
  if (outcome === "passed") return { kind: "clean" };
  return { kind: "not_checked", outcome };
}

export interface SecretsHubSummary {
  /** Projects whose latest audit produced a real Secrets verdict (passed or failed). */
  assessedProjects: number;
  totalFindings: number;
  projectsWithoutAudit: number;
  totalProjects: number;
}

export function summariseSecrets(projects: readonly SecretsProjectDto[]): SecretsHubSummary {
  let assessedProjects = 0;
  let totalFindings = 0;
  let projectsWithoutAudit = 0;
  for (const p of projects) {
    if (p.auditId === null) {
      projectsWithoutAudit += 1;
      continue;
    }
    const o = checkOutcome(p.checks.find((c) => c.checkId === "secrets_in_files"));
    if (o === "passed" || o === "failed") {
      assessedProjects += 1;
      totalFindings += Math.max(p.findings.length, p.summary.total);
    }
  }
  return { assessedProjects, totalFindings, projectsWithoutAudit, totalProjects: projects.length };
}

/** The only text the UI may show as evidence: a value that passes the shared mask check, else the fixed mask. */
export function safeEvidence(value: unknown): string {
  return isMaskedSnippet(value) ? value : MASK_FIXED;
}
