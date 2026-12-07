/**
 * Text that comes from a live target or from a tool reading it (ZAP descriptions, axe help text, page paths) is
 * HOSTILE: a site can put anything in a header, title or response body. These helpers bound it and strip markup and
 * control characters before it goes anywhere. The web still renders it as text only; this is defence in depth.
 */

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

/** Strips tags (ZAP descriptions are HTML fragments), control chars and collapses whitespace, then caps length. */
export function cleanText(input: unknown, max: number): string {
  if (typeof input !== 'string') return '';
  const noTags = input.replace(/<[^>]*>/g, ' ');
  const flat = noTags.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

/**
 * Reduces a URL to its PATH only. The query string and fragment are dropped on purpose: they can carry session
 * tokens, emails or other secrets that must never be stored or shown. Returns null when the URL cannot be parsed or
 * (when expectedOrigin is given) points at another origin.
 */
export function safePath(url: string, expectedOrigin?: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (expectedOrigin !== undefined && u.origin !== expectedOrigin) return null;
  const p = u.pathname.replace(CONTROL_RE, '');
  if (p.length === 0 || !p.startsWith('/')) return '/';
  return p.length > 500 ? p.slice(0, 500) : p;
}

/** Number guard: tool output is untrusted JSON, so every number is checked before use. */
export function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
