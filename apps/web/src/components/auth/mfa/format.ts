// Pure helpers for the MFA screens. No secret, code or recovery code is ever
// logged or put in web storage; these functions only reshape strings.

/** Keeps digits only and caps at 6 (pasted "123 456" becomes "123456"). */
export function normalizeTotpInput(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

/** True for exactly six digits (matches the API's ^[0-9]{6}$). */
export function isValidTotpCode(code: string): boolean {
  return /^[0-9]{6}$/.test(code);
}

/**
 * Trims and removes inner whitespace from a typed/pasted recovery code. Case and
 * dashes are kept: the exact recovery code alphabet is owned by the API, so the
 * web does not guess at it.
 */
export function normalizeRecoveryInput(raw: string): string {
  return raw.replace(/\s+/g, "");
}

/**
 * Lenient shape check only (letters, digits, dashes; 8 to 40 chars). The server
 * is the authority; this just avoids sending obviously empty or junk input.
 */
export function isPlausibleRecoveryCode(code: string): boolean {
  return /^[A-Za-z0-9-]{8,40}$/.test(code);
}

/** Groups a base32 secret in blocks of 4 for reading aloud or typing. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/** Plain-text body for the recovery-codes download (one code per line). */
export function recoveryCodesFileText(codes: readonly string[]): string {
  return [
    "Audit Platform recovery codes",
    "Each code works once. Keep this file somewhere safe and private.",
    "",
    ...codes,
    "",
  ].join("\n");
}
