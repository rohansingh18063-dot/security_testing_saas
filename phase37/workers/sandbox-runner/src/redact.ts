/**
 * Host-side redaction of phase output BEFORE it leaves the runner (to the API, DB, UI). Customer build/test output
 * can echo secrets from fixtures or CI-style env; no secret value may be stored, logged or shown.
 * This is layer 1 of the masking stack; the API schema (size bound) and the web (text-only render) are the others.
 * Patterns are best effort: they reduce, never guarantee. The UI says "output may be incomplete or redacted".
 */
const MASK = '[REDACTED]';

const RULES: { name: string; re: RegExp; replace: string | ((m: string, ...g: string[]) => string) }[] = [
  { name: 'private_key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, replace: MASK },
  { name: 'aws_key_id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: MASK },
  { name: 'github_token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g, replace: MASK },
  { name: 'slack_token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, replace: MASK },
  { name: 'stripe_key', re: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g, replace: MASK },
  { name: 'google_key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, replace: MASK },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, replace: MASK },
  { name: 'bearer', re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi, replace: (_m, scheme) => `${scheme} ${MASK}` },
  { name: 'url_credentials', re: /(:\/\/[^\s/:@]+:)[^\s/@]+@/g, replace: (_m, pre) => `${pre}${MASK}@` },
  {
    name: 'assignment',
    re: /\b([A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(['"]?)[^\s'"]{6,}\3/gi,
    replace: (_m, name, sep, q) => `${name}${sep}${q}${MASK}${q}`,
  },
];

// ANSI escapes and other control characters are removed so output can never carry terminal tricks.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]/g;
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function redactOutput(input: string, maxChars = 16 * 1024): { text: string; redactedCount: number } {
  let text = input.replace(ANSI_RE, '').replace(CTRL_RE, '');
  let count = 0;
  for (const rule of RULES) {
    text = text.replace(rule.re, (...args: unknown[]) => {
      count += 1;
      return typeof rule.replace === 'string' ? rule.replace : (rule.replace as (...a: string[]) => string)(...(args as string[]));
    });
  }
  // Keep the TAIL: the failure is almost always at the end. Truncate after masking so a secret cut in half is never kept.
  if (text.length > maxChars) text = `[... earlier output dropped ...]\n${text.slice(-(maxChars - 64))}`; // 64 = room for the header, so the result never exceeds maxChars
  return { text, redactedCount: count };
}
