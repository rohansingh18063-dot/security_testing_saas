import { MASK_FIXED, scrubText } from '@audit/shared';

/**
 * Redaction applied to every piece of text BEFORE it can reach a prompt. Layers on top of the shared
 * masking helper (scrubText: known token shapes + long mixed runs) with the things a prompt must never
 * carry that scrubText does not catch: low-entropy assignments (password = "hunter2hunter2"), bearer
 * tokens, credentials in connection strings, whole PEM bodies, and common PII (email, SSN, card numbers).
 *
 * The API gateway (3a) redacts again on its side: this is defence in depth, not the only layer.
 * Over-redaction is the accepted failure mode; a leaked secret is not.
 */

export interface RedactResult {
  text: string;
  redactedCount: number;
}

const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/;

/** Line-wise PEM masking so line numbers survive. Every line of the block (header to footer) becomes the mask. */
export function maskPemBlocks(lines: string[]): { lines: string[]; redactedCount: number } {
  const out: string[] = [];
  let inside = false;
  let count = 0;
  for (const line of lines) {
    if (!inside && PEM_BEGIN.test(line)) {
      inside = true;
      count++;
      out.push(MASK_FIXED);
      // A one-line key (BEGIN and END on the same line) closes immediately.
      if (PEM_END.test(line)) inside = false;
      continue;
    }
    if (inside) {
      out.push(MASK_FIXED);
      if (PEM_END.test(line)) inside = false;
      continue;
    }
    out.push(line);
  }
  return { lines: out, redactedCount: count };
}

const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
// scheme://user:password@host  ->  scheme://user:MASK@host
const CONN_RE = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:@/]+):([^\s@/]+)@/gi;
// name = value / name: value / name value, where name smells like a credential.
const ASSIGN_RE =
  /\b([A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|credential)s?[A-Za-z0-9_]*)(\s*[:=]\s*)(["'`]?)([^\s"'`,;)}\]]{6,})(["'`]?)/gi;
// Values that are references to configuration, not secrets: keeping them is useful and safe.
const REFERENCE_VALUE =
  /^(?:process\.env|os\.environ|os\.getenv|getenv|env\.|import\.meta\.env|config\.|settings\.|secrets?\.|vault|\$\{?[A-Z_]+\}?$|<[^>]+>$|\{\{)/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD_RE = /\b(?:\d[ -]?){13,19}\b/g;

function luhn(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Counts non-overlapping occurrences of the mask in a string. */
function countMasks(s: string): number {
  return s.split(MASK_FIXED).length - 1;
}

/**
 * Redacts one string (a single line or a short message). Multi-line PEM blocks are handled by
 * maskPemBlocks for files; here a PEM header is still masked through scrubText.
 */
export function redactForLlm(input: string): RedactResult {
  if (typeof input !== 'string' || input.length === 0) return { text: '', redactedCount: 0 };
  let count = 0;
  let t = input;

  t = t.replace(BEARER_RE, (_m, scheme: string) => {
    count++;
    return `${scheme} ${MASK_FIXED}`;
  });
  t = t.replace(CONN_RE, (_m, scheme: string, user: string) => {
    count++;
    return `${scheme}${user}:${MASK_FIXED}@`;
  });
  t = t.replace(
    ASSIGN_RE,
    (m: string, name: string, sep: string, q1: string, value: string, q2: string) => {
      if (value.includes(MASK_FIXED)) return m; // already masked
      if (REFERENCE_VALUE.test(value)) return m;
      // Quoted values are masked whatever they look like. Unquoted ones only when they look like a
      // literal (digit or symbol present): `token: string` (a type annotation) is kept.
      if (q1 === '' && !/[0-9_+/=.-]/.test(value)) return m;
      count++;
      return `${name}${sep}${q1}${MASK_FIXED}${q2}`;
    },
  );
  t = t.replace(EMAIL_RE, () => {
    count++;
    return '[email]';
  });
  t = t.replace(SSN_RE, () => {
    count++;
    return '[id-number]';
  });
  t = t.replace(CARD_RE, (m: string) => {
    const digits = m.replace(/[ -]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      count++;
      return '[card-number]';
    }
    return m;
  });

  // Known token shapes and long mixed runs (shared helper, also used by the API validator and web).
  const before = countMasks(t);
  t = scrubText(t);
  count += Math.max(0, countMasks(t) - before);

  return { text: t, redactedCount: count };
}
