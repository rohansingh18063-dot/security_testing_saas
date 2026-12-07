// Pure helpers for the T2 module pages (02, 11, 19, 20, 12). No React; unit-tested.
// Rule everywhere: anything unknown or missing becomes "not assessed", never "passed".

import type { T2CheckDto, T2ModuleScopeProjectDto, T2TestInventoryDto } from "@audit/shared";
import type { Outcome } from "../OutcomeBadge";

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Unknown outcome strings fall back to not_assessed so a bad value can never read as passed. */
export function t2Outcome(check: { outcome: unknown } | undefined): Outcome {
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

export function t2ReasonText(check: Pick<T2CheckDto, "reason" | "reasonCode"> | undefined): string {
  if (!check) return "";
  if (check.reason) return check.reason;
  if (check.reasonCode && REASON_TEXT[check.reasonCode]) return REASON_TEXT[check.reasonCode] as string;
  return "";
}

export type T2Body =
  | { kind: "no_audit" }
  | { kind: "not_checked"; outcome: Outcome }
  | { kind: "not_applicable" }
  | { kind: "clean" }
  | { kind: "findings"; count: number };

/**
 * Which body the page shows. `findingCount` is the number of findings listed for this module and project, or null when
 * the list is not available. A passed check with listed findings is shown as findings, never as clean.
 */
export function t2Body(p: T2ModuleScopeProjectDto, checkIds: readonly string[], findingCount: number | null): T2Body {
  if (p.auditId === null) return { kind: "no_audit" };
  const outcomes = checkIds.map((id) => t2Outcome(p.checks.find((c) => c.checkId === id)));
  if ((findingCount ?? 0) > 0 || outcomes.includes("failed")) return { kind: "findings", count: findingCount ?? 0 };
  // Every mandatory check must have passed for a clean statement.
  if (outcomes.length > 0 && outcomes.every((o) => o === "passed")) return { kind: "clean" };
  if (outcomes.length > 0 && outcomes.every((o) => o === "not_applicable")) return { kind: "not_applicable" };
  const firstBad = outcomes.find((o) => o === "error") ?? outcomes.find((o) => o === "not_assessed") ?? "not_assessed";
  return { kind: "not_checked", outcome: firstBad };
}

/** One-line coverage statement: what was looked at and what was not. Never says "secure". */
export function coverageLine(p: Pick<T2ModuleScopeProjectDto, "languagesAssessed" | "unassessedLanguages" | "auditId">): string {
  if (p.auditId === null) return "No audit has run this module for this project, so nothing was assessed.";
  const a = p.languagesAssessed.length > 0 ? p.languagesAssessed.join(", ") : "none";
  const u = p.unassessedLanguages.length > 0 ? p.unassessedLanguages.join(", ") : "none";
  return `Assessed languages: ${a}. Languages present but not assessed: ${u}.`;
}

export type AiNote = { state: "on" | "off" | "failed" | "unknown"; text: string };

/** Plain wording for the AI assistance note. AI never changes severity, status or check outcomes. */
export function aiNote(status: T2ModuleScopeProjectDto["aiStatus"]): AiNote {
  switch (status) {
    case "ok":
      return { state: "on", text: "AI assistance was on for this audit. AI explanations are labelled and never change severity, status or check results." };
    case "failed":
      return { state: "failed", text: "AI assistance was on but did not finish for this audit. Results below do not depend on it." };
    case "disabled":
      return { state: "off", text: "AI assistance was off for this audit. All results come from fixed rules only." };
    default:
      return { state: "unknown", text: "Whether AI assistance ran is not recorded for this audit. Results below come from fixed rules." };
  }
}

/** Test execution is never reported as run on this page: the audit is static only. */
export const EXECUTION_TEXT = "Not run";

export function coverageText(cov: T2TestInventoryDto["coverage"]): string {
  if (cov.status === "imported") {
    const branch = cov.branchPct === null ? "" : `, branches ${cov.branchPct}%`;
    return `Reported by a report committed to the repository (${cov.file}): lines ${cov.linePct}%${branch}. Not measured or verified by this audit.`;
  }
  if (cov.status === "unparseable") {
    return `A coverage report was found (${cov.file}) but could not be read, so no figure is shown.`;
  }
  return "Not run. No coverage report was found in the repository and this audit does not measure coverage.";
}

/** Rough "assertion-free / empty tests" and similar counters from the inventory, in display order. */
export function inventoryRows(inv: T2TestInventoryDto): { label: string; value: number }[] {
  return [
    { label: "Test files", value: inv.testFiles },
    { label: "Test files analysed", value: inv.testFilesAnalysed },
    { label: "Source files", value: inv.sourceFiles },
    { label: "Test cases (approximate)", value: inv.testCases },
    { label: "Suites", value: inv.suites },
    { label: "Skipped tests", value: inv.skipped },
    { label: "Focused tests (only)", value: inv.focused },
    { label: "Todo tests", value: inv.todo },
    { label: "Expected failures", value: inv.expectedFailures },
  ];
}
