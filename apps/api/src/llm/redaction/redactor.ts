import { containsLikelySecret } from '@audit/shared';

/**
 * Mandatory redaction pipeline. EVERY string that leaves for a model (system, messages) and every string that comes back
 * goes through here first. Four things to know:
 *  1. Secrets and PII are replaced with typed placeholders such as <SECRET:aws_access_key#1> or <PII:email#2>.
 *  2. No mapping from placeholder to value is kept anywhere. Nothing re-inserts a value later (docs/08 section 2.1.2:
 *     secrets are never auto-embedded in patches), so there is nothing to leak.
 *  3. After redaction the Phase 1 detector (containsLikelySecret) runs over the result. If it still fires, or the input
 *     is too large to scan with bounded effort, `blocked` is true and the caller MUST NOT send anything.
 *  4. The patterns are heuristics. They reduce risk; they do not prove absence. Residual risk is documented in
 *     docs/llm-gateway.md and is the reason for the zdr_only default and the org opt-in.
 *
 * All regexes are linear or bounded (no nested open-ended quantifiers) so hostile text cannot stall the API (ReDoS).
 */

/** Above this many characters across one payload part we refuse rather than scan (bounded CPU). */
export const MAX_REDACTION_SCAN_CHARS = 600_000;

export interface RedactionStats {
  redactedCount: number;
  byKind: Record<string, number>;
}

export interface RedactionResult extends RedactionStats {
  text: string;
  blocked: boolean;
  blockedReason?: 'too_large' | 'residual_secret';
}

type Rule = {
  kind: string;
  group: 'SECRET' | 'PII';
  re: RegExp;
  /** Custom replacement; receives the match and a function that mints the placeholder. Default: replace whole match. */
  replace?: (match: string, groups: string[], ph: () => string) => string;
};

// Zero-width and BOM characters can split a token so a pattern misses it. They are removed before scanning,
// and the cleaned text is what gets sent.
const INVISIBLE_RE = /[​-‏⁠﻿­]/g;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const ASSIGN_KEYWORDS =
  '(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|auth)';

// Values that are not secrets: type names, literals, environment lookups, existing placeholders.
const BENIGN_VALUE_RE =
  /^(?:string|number|boolean|object|null|undefined|true|false|none|required|any|void|unknown|process\.env\S*|os\.environ\S*|env\.\S*|getenv\S*|<[A-Z]+:[a-z_]+#\d+>)$/i;

function luhnOk(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

// Order matters: specific token shapes first, then structured credentials, then key=value, then the generic detector,
// then PII. Each text span is replaced once; later rules never see an earlier placeholder's inner text.
const RULES: Rule[] = [
  { kind: 'private_key', group: 'SECRET', re: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g },
  { kind: 'aws_access_key', group: 'SECRET', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'github_token', group: 'SECRET', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { kind: 'slack_token', group: 'SECRET', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { kind: 'slack_webhook', group: 'SECRET', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,}/g },
  { kind: 'stripe_key', group: 'SECRET', re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  // sk-... covers OpenAI-style and sk-ant-... style keys. TODO(pin on first install): provider key formats change; the
  // generic detector below is the backstop.
  { kind: 'api_key', group: 'SECRET', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g },
  { kind: 'google_api_key', group: 'SECRET', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'npm_token', group: 'SECRET', re: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  { kind: 'jwt', group: 'SECRET', re: /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g },
  {
    // scheme://user:password@host -> keep scheme and host, drop the credentials.
    kind: 'url_credentials',
    group: 'SECRET',
    re: /\b([a-z][a-z0-9+.-]{1,20}:\/\/)([^\s/:@]{1,200}):([^\s/@]{1,200})@/gi,
    replace: (_m, g, ph) => `${g[0]}${ph()}@`,
  },
  {
    kind: 'bearer',
    group: 'SECRET',
    re: /\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{8,})/gi,
    replace: (_m, g, ph) => `${g[0]} ${ph()}`,
  },
  {
    // password = "x", API_KEY: x, "token": "x". Keeps the name and separator so the code still reads naturally.
    kind: 'credential_value',
    group: 'SECRET',
    re: new RegExp(
      // (?<!<) keeps the rule off the "SECRET" inside an earlier placeholder such as <SECRET:aws_access_key#1>.
      `(?<!<)\\b([A-Za-z0-9_.-]{0,60}${ASSIGN_KEYWORDS}[A-Za-z0-9_.-]{0,60})(["']?\\s{0,3}[:=]\\s{0,3}["']?)([^\\s"'\`,;)}\\]]{4,300})`,
      'gi',
    ),
    replace: (m, g, ph) => (BENIGN_VALUE_RE.test(g[2] ?? '') ? m : `${g[0]}${g[1]}${ph()}`),
  },
  {
    // Same detector as Phase 1 (containsLikelySecret): a 20+ run of base64/url-safe characters that mixes letters and digits.
    // Over-redacts long identifiers and paths; that is the safe direction and it keeps the post-check consistent.
    kind: 'high_entropy',
    group: 'SECRET',
    re: /[A-Za-z0-9+/=_-]{20,}/g,
    replace: (m, _g, ph) => (/[0-9]/.test(m) && /[A-Za-z]/.test(m) ? ph() : m),
  },
  { kind: 'email', group: 'PII', re: /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}\b/g },
  { kind: 'us_ssn', group: 'PII', re: /\b\d{3}-\d{2}-\d{4}\b/g },
  {
    kind: 'payment_card',
    group: 'PII',
    re: /\b(?:\d[ -]?){13,19}\b/g,
    replace: (m, _g, ph) => {
      const digits = m.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhnOk(digits) ? ph() : m;
    },
  },
  // Needs a leading + or separators so bare long numbers (timestamps, ids) are not mistaken for phone numbers.
  { kind: 'phone', group: 'PII', re: /(?:\+\d[\d\s().-]{8,16}\d|\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b)/g },
  { kind: 'ip_address', group: 'PII', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g },
];

/**
 * A redactor instance numbers placeholders consistently across all parts of one request
 * (same kind -> #1, #2, ... across system and every message) and accumulates the counts.
 */
export function createRedactor(): {
  redact(text: string): RedactionResult;
  stats(): RedactionStats;
  /** Puts original UUIDs back for aliases <ID#1>..<ID#maxAlias>. UUIDs are identifiers, not secrets. */
  restoreIds(text: string, maxAlias?: number): string;
  idAliasCount(): number;
} {
  const counters: Record<string, number> = {};
  const byKind: Record<string, number> = {};
  let total = 0;
  // Canonical UUIDs (finding ids, audit ids) trip the generic secret detector, yet the model must be able to refer to them
  // so replies stay evidence-linked. They are swapped for <ID#n> before scanning and swapped back in the reply, only for
  // ids that were in the request. This mapping holds identifiers only (never secrets), lives for one call, is never stored.
  const aliasOf = new Map<string, number>();
  const idOf: string[] = [];

  const mint = (rule: Rule): string => {
    counters[rule.kind] = (counters[rule.kind] ?? 0) + 1;
    byKind[rule.kind] = (byKind[rule.kind] ?? 0) + 1;
    total += 1;
    return `<${rule.group}:${rule.kind}#${counters[rule.kind]}>`;
  };

  return {
    redact(input: string): RedactionResult {
      if (typeof input !== 'string') {
        return { text: '', redactedCount: 0, byKind: {}, blocked: true, blockedReason: 'too_large' };
      }
      if (input.length > MAX_REDACTION_SCAN_CHARS) {
        // Not scanned, not returned: the caller must not send it.
        return { text: '', redactedCount: 0, byKind: {}, blocked: true, blockedReason: 'too_large' };
      }
      const before = total;
      let out = input.replace(INVISIBLE_RE, '');
      out = out.replace(UUID_RE, (u) => {
        const k = u.toLowerCase();
        let n = aliasOf.get(k);
        if (n === undefined) {
          idOf.push(k);
          n = idOf.length;
          aliasOf.set(k, n);
        }
        return `<ID#${n}>`;
      });
      for (const rule of RULES) {
        // Fresh RegExp per use: the shared ones carry lastIndex state.
        out = out.replace(new RegExp(rule.re.source, rule.re.flags), (...args: unknown[]) => {
          // replace callback args: match, ...groups, offset, string. Groups are the captured strings (maybe undefined).
          const groupCount = args.length - 3 - (typeof args[args.length - 1] === 'object' ? 1 : 0);
          const match = args[0] as string;
          const groups = args.slice(1, 1 + Math.max(0, groupCount)).map((g) => (typeof g === 'string' ? g : ''));
          if (rule.replace) {
            // The rule decides; placeholder minted lazily so benign matches do not count.
            return rule.replace(match, groups, () => mint(rule));
          }
          return mint(rule);
        });
      }
      // Post-check with the Phase 1 detector. Fail closed.
      if (containsLikelySecret(out)) {
        return { text: '', redactedCount: total - before, byKind: { ...byKind }, blocked: true, blockedReason: 'residual_secret' };
      }
      return { text: out, redactedCount: total - before, byKind: { ...byKind }, blocked: false };
    },
    stats: () => ({ redactedCount: total, byKind: { ...byKind } }),
    restoreIds: (text: string, maxAlias: number = Number.MAX_SAFE_INTEGER) =>
      text.replace(/<ID#(\d{1,6})>/g, (m, d: string) => {
        const n = Number(d);
        return n >= 1 && n <= Math.min(maxAlias, idOf.length) ? idOf[n - 1]! : m;
      }),
    idAliasCount: () => idOf.length,
  };
}

/** One-shot helper. */
export function redactText(input: string): RedactionResult {
  return createRedactor().redact(input);
}

export interface RedactedParts {
  parts: string[];
  redactedCount: number;
  byKind: Record<string, number>;
  blocked: boolean;
  blockedReason?: 'too_large' | 'residual_secret';
}

/** Redacts several strings with one shared numbering. If any part is blocked the whole result is blocked and empty. */
export function redactParts(parts: string[]): RedactedParts {
  const r = createRedactor();
  const out: string[] = [];
  for (const p of parts) {
    const res = r.redact(p);
    if (res.blocked) {
      const s = r.stats();
      return { parts: [], redactedCount: s.redactedCount, byKind: s.byKind, blocked: true, blockedReason: res.blockedReason };
    }
    out.push(res.text);
  }
  const s = r.stats();
  return { parts: out, redactedCount: s.redactedCount, byKind: s.byKind, blocked: false };
}
