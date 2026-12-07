/**
 * Small text helpers shared by the module 03 and 04 runners and the schema parsers.
 * Everything parsed here comes from an untrusted repository: names are hostile text. They are cleaned
 * and length-capped before they are stored, and rendered as text (or escaped for Mermaid) by the web.
 */

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]+/g;

/** Strips control characters (newlines included) and caps the length. Never returns a non-string. */
export function cleanText(s: unknown, max: number): string {
  const t = typeof s === 'string' ? s.replace(CONTROL, ' ').trim() : '';
  return t.length > max ? t.slice(0, max) : t;
}

export const MAX_IDENT = 128;
export const MAX_TYPE = 64;

/** Unquotes one SQL/Python identifier ("x", `x`, [x]) and cleans it. Returns '' when nothing usable is left. */
export function cleanIdent(raw: string): string {
  let s = raw.trim();
  if (s.length >= 2) {
    const a = s[0];
    const b = s[s.length - 1];
    if ((a === '"' && b === '"') || (a === '`' && b === '`') || (a === '[' && b === ']') || (a === "'" && b === "'")) {
      s = s.slice(1, -1);
    }
  }
  return cleanText(s, MAX_IDENT);
}

/**
 * Restricts an identifier to a safe charset for use inside fixed-text finding descriptions.
 * Anything else becomes '_' so a hostile table name cannot smuggle prose or markup into a finding.
 */
export function safeIdentForText(name: string): string {
  return name.replace(/[^A-Za-z0-9_$.]/g, '_').slice(0, 63);
}

/**
 * Relative forward-slash path or null. A leading '/scan/' (container mount point) is removed.
 * Absolute paths, '..' segments, drive letters and control characters are rejected, never repaired.
 */
export function safeRelPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length === 0 || p.length > 1024) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return null;
  let s = p.replaceAll('\\', '/');
  if (s.startsWith('/scan/')) s = s.slice('/scan/'.length);
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  if (s.split('/').includes('..')) return null;
  s = s.replace(/^(\.\/)+/, '');
  return s.length > 0 ? s : null;
}

/** 1-based line number of a character offset (counts '\n'). */
export function lineAt(text: string, offset: number): number {
  // Newline offsets are indexed once per text (single-entry cache) so many calls on one large file stay O(log n)
  // each instead of O(n): a hostile file with ~100k statements/blocks must not make the parser quadratic.
  if (lineIndexText !== text) {
    const nl: number[] = [];
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) nl.push(i);
    lineIndexText = text;
    lineIndex = nl;
  }
  const end = Math.min(offset, text.length);
  // Count newlines at positions < end.
  let lo = 0;
  let hi = lineIndex.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((lineIndex[mid] as number) < end) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1;
}
let lineIndexText = '';
let lineIndex: number[] = [];

/**
 * Splits `s` on `sep` at nesting depth 0 (parentheses, brackets, braces). Quotes are NOT interpreted:
 * callers blank string contents first (see blankStrings) so a quote character cannot unbalance anything.
 * Unbalanced closers never push the depth below 0.
 */
export function splitTopLevel(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === sep && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

/**
 * Index of the ')' that closes the '(' at `openIdx`, or -1. Quotes must already be blanked by the caller.
 * Bounded by the text length, so hostile nesting cannot loop forever.
 */
export function matchParen(s: string, openIdx: number, maxScan: number = 40_000): number {
  let depth = 0;
  const stop = Math.min(s.length, openIdx + maxScan);
  for (let i = openIdx; i < stop; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
