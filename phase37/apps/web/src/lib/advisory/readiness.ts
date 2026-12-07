// Pure verdict logic for the Production Readiness page. The server decides the verdict (packages/shared
// evaluateReadiness), but the UI re-checks it against the lists in the same response and shows the WORSE of the two,
// so a bug or a tampered response can never display an optimistic verdict. Unrecognised server verdicts
// (including a literal "ready") are never shown as positive.

import type { Outcome } from "@/components/OutcomeBadge";
import type { ReadinessResult, UiVerdict } from "./types";

const OUTCOMES: readonly Outcome[] = ["passed", "failed", "not_assessed", "not_applicable", "error"];

/** Unknown or missing outcomes become "not_assessed": never "passed". */
export function normaliseOutcome(value: unknown): Outcome {
  return typeof value === "string" && (OUTCOMES as readonly string[]).includes(value)
    ? (value as Outcome)
    : "not_assessed";
}

const RANK: Record<UiVerdict, number> = {
  not_ready: 0,
  cannot_be_assessed: 1,
  conditionally_ready: 2,
  ready_based_on_assessed_scope: 3,
};

function asVerdict(v: unknown): UiVerdict | null {
  return v === "not_ready" || v === "conditionally_ready" || v === "ready_based_on_assessed_scope" ? v : null;
}

const len = (x: unknown): number => (Array.isArray(x) ? x.length : 0);

type Lists = Pick<ReadinessResult, "mandatoryBlockers" | "recommendedGaps" | "unassessedScope" | "assessedCheckCount">;

/** Verdict derived from the lists alone (mirrors the engine: blockers or nothing assessed -> not ready). */
export function deriveVerdict(r: Lists): UiVerdict {
  if (len(r.mandatoryBlockers) > 0) return "not_ready";
  if (!(typeof r.assessedCheckCount === "number" && r.assessedCheckCount > 0)) return "not_ready";
  // Anything not assessed, even if not mandatory, stops the top wording.
  if (len(r.recommendedGaps) > 0 || len(r.unassessedScope) > 0) return "conditionally_ready";
  return "ready_based_on_assessed_scope";
}

/** Worst of (derived, server). An unrecognised server verdict counts as "cannot be assessed". */
export function resolveVerdict(result: ReadinessResult): UiVerdict {
  const derived = deriveVerdict(result);
  const server = asVerdict(result.verdict) ?? "cannot_be_assessed";
  return RANK[server] < RANK[derived] ? server : derived;
}

export type VerdictTone = "blocked" | "unknown" | "open" | "clear";

export interface VerdictCopy {
  headline: string;
  detail: string;
  tone: VerdictTone;
}

export function verdictCopy(verdict: UiVerdict): VerdictCopy {
  switch (verdict) {
    case "not_ready":
      return {
        headline: "Not ready",
        detail:
          "At least one mandatory check failed, errored or was not assessed, or nothing was assessed at all. Fix or run the checks listed below, then run a new audit.",
        tone: "blocked",
      };
    case "cannot_be_assessed":
      return {
        headline: "Cannot be assessed",
        detail: "The result could not be read with confidence, so no verdict is given. Not assessed is not the same as passed.",
        tone: "unknown",
      };
    case "conditionally_ready":
      return {
        headline: "Conditionally ready",
        detail: "No mandatory check is blocking, but some recommended checks are open or were not assessed. This is not a guarantee.",
        tone: "open",
      };
    case "ready_based_on_assessed_scope":
      return {
        headline: "No blockers found in the assessed scope",
        detail: "This covers only what these checks look at. It is not a guarantee that the project is secure or fit for production.",
        tone: "clear",
      };
  }
}

/** "check_not_in_results" -> "check not in results". Text only; never trusted as markup. */
export function humaniseCode(code: string | null | undefined): string {
  return typeof code === "string" && code.length > 0 ? code.replace(/[_-]+/g, " ") : "";
}
