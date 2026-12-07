import type { AiAnnotation, TriageSuggestion } from "@/lib/ai/types";

export const TRIAGE_TEXT: Readonly<Record<TriageSuggestion, string>> = {
  likely_false_positive: "AI suggests this is likely a false positive",
  likely_real: "AI suggests this is likely a real problem",
  needs_review: "AI suggests a person should review this",
};

export const CONFIDENCE_TEXT: Readonly<Record<AiAnnotation["confidence"], string>> = {
  low: "Low confidence",
  medium: "Medium confidence",
  high: "High confidence",
};

export const KIND_TITLE: Readonly<Record<AiAnnotation["kind"], string>> = {
  triage: "Triage suggestion",
  explanation: "Explanation",
  correlation: "Related findings",
  narrative: "Audit summary",
};

/** Unknown values from the API fall back to the safest wording instead of throwing. */
export function triageText(s: unknown): string {
  return typeof s === "string" && s in TRIAGE_TEXT ? TRIAGE_TEXT[s as TriageSuggestion] : TRIAGE_TEXT.needs_review;
}

export function confidenceText(c: unknown): string {
  return typeof c === "string" && c in CONFIDENCE_TEXT ? CONFIDENCE_TEXT[c as AiAnnotation["confidence"]] : "Confidence unknown";
}
