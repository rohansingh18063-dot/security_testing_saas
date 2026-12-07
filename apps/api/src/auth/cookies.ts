import { createHash } from 'node:crypto';

/**
 * Minimal Cookie-header parser (avoids a dependency on cookie-parser).
 * Returns only well-formed name=value pairs; first occurrence of a name wins.
 */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const name = part.slice(0, idx).trim();
    let value = part.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    // Our tokens are base64url, so no decoding is needed; keep raw to avoid decode exceptions.
    if (name && !(name in out)) out[name] = value;
  }
  return out;
}

/** SHA-256 of the opaque session token; this digest is the only thing stored server-side. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Accepts only the shape we issue: 32 random bytes as base64url (43 chars). */
export function looksLikeToken(value: string | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
