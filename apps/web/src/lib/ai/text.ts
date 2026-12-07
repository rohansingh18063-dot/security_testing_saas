// Text-only handling of AI output. AI text is untrusted: it may echo prompt
// injection from customer code. It is only ever rendered as React text nodes
// (never HTML or markdown). This is a last-layer defence on top of server redaction.

import { MASK_FIXED } from "@audit/shared";

export const AI_LABEL_TEXT = "AI-generated suggestion, not a verdict";
export const MAX_AI_TEXT = 4000;

// Control chars (keep \n and \t) and bidi override/isolate chars that can disguise text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

// Obviously secret-shaped tokens. Conservative on purpose: a false mask is cheap.
// Patterns: AWS access key id, GitHub tokens, Stripe-style keys, Slack tokens,
// JWT-like triples, PEM private key headers.
const SECRET_SHAPES: readonly RegExp[] = [
  /\bAKIA[0-9A-Z]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];

/** Cleans AI text for display: strips control chars, masks secret-shaped tokens, caps length. */
export function sanitizeAiText(input: unknown): string {
  if (typeof input !== "string") return "";
  let out = input.replace(CONTROL, "");
  for (const re of SECRET_SHAPES) out = out.replace(re, MASK_FIXED);
  if (out.length > MAX_AI_TEXT) out = `${out.slice(0, MAX_AI_TEXT)}…`;
  return out.trim();
}
