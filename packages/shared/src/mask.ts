// Secret masking contract (Sprint 4). NO secret value may be stored, logged, sent or shown.
// Layers: gitleaks --redact=100 (worker never sees values), this module (adapter, API validator,
// API mapper, web display), and a DB CHECK constraint on audit_findings.

/** The only evidence text ever stored/shown for a secret. Length-independent on purpose. */
export const MASK_FIXED = '************';

/**
 * Public, well-known identifier prefixes per gitleaks rule id (max 4 chars of [A-Za-z0-9_-]).
 * The prefix is taken from the RULE, never from the secret value.
 */
export const SECRET_RULE_PREFIXES: Record<string, string> = {
  'aws-access-token': 'AKIA',
  'github-pat': 'ghp_',
  'github-oauth': 'gho_',
  'github-app-token': 'ghs_',
  'slack-bot-token': 'xoxb',
  'slack-user-token': 'xoxp',
  'stripe-access-token': 'sk_l',
};

/** Evidence snippet for a secret finding: optional rule-derived prefix + the fixed mask. */
export function buildMaskedSnippet(ruleId: string): string {
  const prefix = Object.prototype.hasOwnProperty.call(SECRET_RULE_PREFIXES, ruleId)
    ? SECRET_RULE_PREFIXES[ruleId]!
    : '';
  return prefix + MASK_FIXED;
}

const MASKED_RE = /^[A-Za-z0-9_-]{0,4}\*{12}$/;

/** True only for '<=4 safe chars' + exactly 12 asterisks. Anything else is not a valid mask. */
export function isMaskedSnippet(s: unknown): s is string {
  return typeof s === 'string' && MASKED_RE.test(s);
}

// Specific token shapes. Built without the global flag for tests; scrubText uses fresh global copies.
const SPECIFIC_SOURCES: string[] = [
  'AKIA[0-9A-Z]{16}',
  'gh[pousr]_[A-Za-z0-9]{20,}',
  'xox[baprs]-[A-Za-z0-9-]{10,}',
  'sk_(?:live|test)_[A-Za-z0-9]{16,}',
  // PEM private key header (the body follows on later lines; the header alone is already a signal).
  '-----BEGIN [A-Z ]*PRIVATE KEY-----',
  // JWT-looking: header starts with base64url of '{"' ("eyJ"), three base64url parts.
  'eyJ[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}',
];
const GENERIC_SOURCE = '[A-Za-z0-9+/=_-]{20,}';

/** A generic long run only counts when it mixes letters and digits (skips plain words/paths). */
function isMixedRun(run: string): boolean {
  return /[0-9]/.test(run) && /[A-Za-z]/.test(run);
}

/** Heuristic: does this text look like it contains a credential? Never throws, never echoes. */
export function containsLikelySecret(text: string): boolean {
  if (typeof text !== 'string' || text.length === 0) return false;
  for (const src of SPECIFIC_SOURCES) {
    if (new RegExp(src).test(text)) return true;
  }
  for (const m of text.matchAll(new RegExp(GENERIC_SOURCE, 'g'))) {
    if (isMixedRun(m[0])) return true;
  }
  return false;
}

/** Replace every likely-secret match with MASK_FIXED. */
export function scrubText(text: string): string {
  let out = text;
  for (const src of SPECIFIC_SOURCES) {
    out = out.replace(new RegExp(src, 'g'), MASK_FIXED);
  }
  return out.replace(new RegExp(GENERIC_SOURCE, 'g'), (run) => (isMixedRun(run) ? MASK_FIXED : run));
}
