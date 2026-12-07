/**
 * Open-redirect guard for the `next` query parameter. Returns `raw` only when it
 * is a same-origin relative path; otherwise returns `fallback`.
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return fallback;
  // Must be a path-absolute reference.
  if (!raw.startsWith("/")) return fallback;
  // "//host" is protocol-relative; "/\host" is treated as "//host" by browsers.
  if (raw.startsWith("//") || raw.includes("\\")) return fallback;
  // Control chars (tab/newline are stripped by URL parsers, enabling "/\t/evil.com").
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  // Belt and braces: resolve against a dummy origin and require it to stay put.
  try {
    const base = "http://same-origin.invalid";
    if (new URL(raw, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  // Never bounce back into the auth pages.
  if (/^\/(login|signup)(\/|\?|#|$)/.test(raw)) return fallback;
  return raw;
}
