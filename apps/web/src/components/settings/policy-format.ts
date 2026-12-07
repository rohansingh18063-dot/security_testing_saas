// Pure helpers for the policy and retention forms. No React.

export type LlmPolicy = "disabled" | "zdr_only" | "redacted" | "allow_all";

export const LLM_POLICY_OPTIONS: readonly { value: LlmPolicy; label: string; effect: string }[] = [
  {
    value: "disabled",
    label: "Off",
    effect: "No code or finding text is ever sent to an AI provider. AI features stay unavailable.",
  },
  {
    value: "zdr_only",
    label: "Zero-retention providers only",
    effect: "Text may be sent only to providers that contractually keep no copy of it.",
  },
  {
    value: "redacted",
    label: "Redacted text only",
    effect: "Secrets and personal data are removed before any text is sent to an AI provider.",
  },
  {
    value: "allow_all",
    label: "Allow all",
    effect: "Code excerpts may be sent to an AI provider as they are. Choose this only if your own policies allow it.",
  },
];

export function llmEffect(policy: string): string {
  return LLM_POLICY_OPTIONS.find((o) => o.value === policy)?.effect ?? "Unknown policy value.";
}

/** Blank means "no limit" (null). Returns undefined when the text is not a valid amount. */
export function parseBudgetDollarsToCents(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export function centsToDollarsText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

/** Client-side bounds. The API is authoritative; its exact limits are not in the contract. */
export const MAX_RETENTION_DAYS = 3650;

/** Whole number in [min, MAX_RETENTION_DAYS], else undefined. */
export function parseDays(text: string, min: number): number | undefined {
  const t = text.trim();
  if (!/^\d{1,5}$/.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= MAX_RETENTION_DAYS ? n : undefined;
}

export function describeSourceRetention(days: number): string {
  if (days === 0) return "Raw source is deleted as soon as an audit finishes.";
  return `Raw source is kept for ${days} day${days === 1 ? "" : "s"}, then deleted.`;
}
