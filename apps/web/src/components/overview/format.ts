// Pure display helpers for the Overview, Coverage and Risk pages. No React.
import type { Outcome } from "@/components/OutcomeBadge";

export type Readiness = "not_ready" | "conditionally_ready" | "ready_assessed_scope";

/** Qualified wording required by Doc 09 principle 2. Never "secure". */
export const READINESS_LABEL: Record<Readiness, string> = {
  not_ready: "Not ready",
  conditionally_ready: "Conditionally ready",
  ready_assessed_scope: "Ready based on assessed scope",
};

export const READINESS_NOTE: Record<Readiness, string> = {
  not_ready: "At least one mandatory check failed or was not assessed, or the assessed scope is too small to judge.",
  conditionally_ready: "Nothing mandatory failed, but some planned checks were not assessed. Review the coverage page.",
  ready_assessed_scope:
    "No issues found in the checks we assessed. Anything not assessed is not covered by this verdict.",
};

/** 0..1 fraction to a whole-number percentage string. Clamps and tolerates bad input. */
export function pct(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return "n/a";
  return `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
}

/** Score as text; null means hidden because coverage is too low. */
export function scoreText(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return "n/a";
  return String(Math.round(score));
}

/** Coverage threshold below which a score is hidden (Doc 09 section 3). */
export const MIN_DISPLAY_COVERAGE = 0.8;

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Narrow an API string to one of the five outcomes; unknown values count as not assessed (never as passed). */
export function toOutcome(value: string): Outcome {
  return (OUTCOMES as readonly string[]).includes(value) ? (value as Outcome) : "not_assessed";
}

/** Short date + time for an ISO string; empty string when unparseable. */
export function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** First 7 chars of a commit/hash; passes other labels through. */
export function shortCommit(commit: string): string {
  return /^[0-9a-f]{12,}$/i.test(commit) ? commit.slice(0, 7) : commit;
}

/** Where to go to act on a reason code. Only routes that exist; unknown codes get no link. */
export function fixLinkForReason(reasonCode: string): { href: string; label: string } | null {
  switch (reasonCode) {
    case "no_audit_yet":
      return { href: "/audits/new", label: "Start an audit" };
    case "no_live_target":
      return { href: "/audits/new", label: "Add a live target in a new audit" };
    case "mode_b_off":
    case "mode_b_disabled":
      return { href: "/settings/policy", label: "Review the AI and data policy" };
    case "no_lockfile":
    case "missing_lockfile":
      return { href: "/security/dependencies", label: "See which lockfile is missing" };
    default:
      return null;
  }
}
