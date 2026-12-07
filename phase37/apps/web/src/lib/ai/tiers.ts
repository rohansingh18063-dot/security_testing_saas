// Plain-language description of each policy tier: what leaves the platform.
// LEGAL-SENSITIVE copy: counsel must review before AI is enabled (see integration note).
// We state only what the platform itself does. Provider behaviour is described as
// "the provider's terms", never promised on the provider's behalf.

import type { LlmPolicyTier } from "./types";

export interface TierInfo {
  tier: LlmPolicyTier;
  title: string;
  summary: string;
  /** What leaves the platform under this tier. */
  leaves: string;
  /** Who holds the data afterwards. */
  after: string;
}

/** Bump when STANDARD_TERMS_TEXT changes, so older acceptances stop counting. */
// Must equal STANDARD_TERMS_VERSION in packages/shared/src/llm.ts (3a); the server compares it exactly.
// Reviewer fix: this was "standard-2026-12-v1", which the server would never treat as current.
export const STANDARD_TERMS_VERSION = "2026-12-v1";

export const STANDARD_TERMS_TEXT =
  "I understand that, with the Standard tier, redacted excerpts of my code and details of findings are sent to a third-party AI provider under that provider's standard terms. " +
  "The provider may keep this data for a period that this platform does not control, and this platform cannot verify what the provider does with it. " +
  "I am allowed to make this decision for my organisation and I accept it.";

export const TIERS: readonly TierInfo[] = [
  {
    tier: "zdr_only",
    title: "Zero data retention only (recommended)",
    summary: "Only providers that have agreed in writing not to keep your data are used.",
    leaves: "Redacted excerpts around the evidence lines, finding titles and rule names, and file paths.",
    after: "Under the zero-data-retention agreement the provider should not keep it. If no such provider is set up, AI simply does not run.",
  },
  {
    tier: "standard",
    title: "Standard provider terms",
    summary: "Uses any configured provider under its normal terms. Needs your explicit acceptance below.",
    leaves: "The same redacted excerpts, titles, rule names and file paths.",
    after: "The provider may keep it for a time we do not control, under its own terms.",
  },
  {
    tier: "byok",
    title: "Your own provider account (bring your own key)",
    summary: "Requests go through your own account with an AI provider.",
    leaves: "The same redacted excerpts, titles, rule names and file paths, sent to your provider account.",
    after: "Your agreement with that provider applies. Your key is stored encrypted and is never shown.",
  },
  {
    tier: "self_hosted",
    title: "Your own AI server",
    summary: "Requests go to a model that you run.",
    leaves: "The same redacted excerpts, titles, rule names and file paths, sent to the address you configure.",
    after: "It stays with whoever runs that server, which is you.",
  },
];

export const NEVER_SENT: readonly string[] = [
  "Secret values. Anything that looks like a key, token or password is removed before sending.",
  "Your whole upload. Only short excerpts near the evidence lines are used.",
  "Anything when AI is switched off or no tier has been chosen.",
];

export function tierInfo(tier: LlmPolicyTier): TierInfo {
  return TIERS.find((t) => t.tier === tier)!;
}
