/**
 * Free text from people (business rules, evidence notes, attestations) must never contain a credential: it is stored
 * and may later reach an LLM through the gateway. This is a cheap first line (the gateway redacts again); it rejects
 * rather than silently edits, so the person removes the secret at the source.
 *
 * It matches shapes, not values, and never echoes the match. False negatives are possible: the UI says
 * "do not paste secrets" and the LLM gateway redacts independently (layered masking).
 */
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id shape
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, // GitHub token shape
  /\bsk-[A-Za-z0-9_-]{20,}\b/, // common API-key prefix shape
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, // Slack token shape
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT shape
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{8,}/i, // key = value with a long value
];

export function containsLikelySecret(text: string): boolean {
  return SECRET_SHAPES.some((re) => re.test(text));
}

/** Plain-language rejection message. Never includes the offending text. */
export const SECRET_REJECTION_MESSAGE =
  'This text looks like it contains a password, key or token. Remove it and describe it in words instead.';
