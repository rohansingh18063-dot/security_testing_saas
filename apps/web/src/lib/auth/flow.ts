// Pure helpers for the second-step sign-in pages (/login/mfa, /login/mfa-enrol, /login/sso).
// No React, no network, no storage: everything here is a string or object transform so it can be tested alone.
import { SSO_FAILURES, safeReturnTo } from "@audit/shared";
import { ApiError } from "../api-client";
import { safeNextPath } from "../safe-next-path";

/** Where a post-login redirect goes when no safe `next` was given. */
export const DEFAULT_NEXT = "/";

export interface AuthFragment {
  /** MFA challenge from the password step or the SSO callback (second step). */
  challenge?: string;
  /** Enrolment token (member must enrol two-factor before any session exists). */
  token?: string;
  /** Same-origin relative path to open after sign-in. */
  next: string;
}

/**
 * Reads `#challenge=..&token=..&next=..` (the API puts the SSO challenge and enrolment token in the URL fragment so
 * they never reach a server or an access log). Values are length-capped; `next` is validated as a same-origin path.
 */
export function parseAuthFragment(hash: string): AuthFragment {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const p = new URLSearchParams(raw);
  const pick = (k: string): string | undefined => {
    const v = p.get(k);
    return v && v.length >= 20 && v.length <= 2048 && !/\s/.test(v) ? v : undefined;
  };
  return {
    challenge: pick("challenge"),
    token: pick("token"),
    next: safeNextPath(p.get("next"), DEFAULT_NEXT),
  };
}

/** Fragment used when our own pages hand a token to the next page (kept out of the query string on purpose). */
export function buildAuthFragment(parts: { challenge?: string; token?: string; next?: string }): string {
  const p = new URLSearchParams();
  if (parts.challenge) p.set("challenge", parts.challenge);
  if (parts.token) p.set("token", parts.token);
  if (parts.next && parts.next !== DEFAULT_NEXT) p.set("next", parts.next);
  return `#${p.toString()}`;
}

export const MFA_PATH = "/login/mfa";
export const MFA_ENROL_PATH = "/login/mfa-enrol";
export const SSO_PATH = "/login/sso";

/**
 * Where to send the browser when any API call answers 403 mfa_enrolment_required. Returns null when the user is
 * already on a /login page (no redirect loop). Only a same-origin path goes into `next` (safeNextPath); the URL never
 * holds a token or secret.
 */
export function mfaEnrolRedirectTarget(loc: { pathname: string; search?: string }): string | null {
  if (/^\/(login|signup)(\/|$)/.test(loc.pathname)) return null;
  const next = safeNextPath(`${loc.pathname}${loc.search ?? ""}`, DEFAULT_NEXT);
  return next === DEFAULT_NEXT ? MFA_ENROL_PATH : `${MFA_ENROL_PATH}${buildAuthFragment({ next })}`;
}

export function mfaEnrolUrl(parts: { token?: string; next?: string }): string {
  return parts.token ? `${MFA_ENROL_PATH}${buildAuthFragment(parts)}` : MFA_ENROL_PATH;
}

// ---------------------------------------------------------------- API error classification

export function apiCode(err: unknown): string | undefined {
  return err instanceof ApiError ? err.code : undefined;
}

/** 403 from any guarded call when the org requires two-factor and this member has none. */
export function isMfaEnrolmentRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && err.code === "mfa_enrolment_required";
}

/** 403 when the org permits only single sign-on. */
export function isSsoRequired(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && err.code === "sso_required";
}

function ref(err: unknown): string {
  return err instanceof ApiError && err.requestId ? ` (reference ${err.requestId})` : "";
}

export const SSO_REQUIRED_MESSAGE =
  "Your organisation only allows single sign-on. Password sign-in is switched off, so use Sign in with SSO instead.";

export const THROTTLE_MESSAGE =
  "Too many wrong attempts. For your security sign-in is paused for a few minutes. Wait, then try again. If you lost your device, use a recovery code instead.";

/** Second sign-in step (POST /auth/mfa/login). The API answers every bad code or expired challenge the same way. */
export function mfaLoginErrorMessage(err: unknown, usingRecovery = false): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return THROTTLE_MESSAGE;
    if (err.status === 400 || err.status === 401) {
      return usingRecovery
        ? "That recovery code did not work. Each code works once and must be typed as shown. If it keeps failing, go back and sign in again."
        : "That code did not work, or this sign-in step has expired (it lasts 5 minutes). Check the code and try again, or go back and sign in again.";
    }
    if (err.status === 403 && err.code === "sso_required") return SSO_REQUIRED_MESSAGE;
  }
  return `Something went wrong. Please try again${ref(err)}.`;
}

export type EnrolPhase = "start" | "verify";

/** Enrolment (token or session). `already_enrolled` and 401 are real, distinct states, not generic failures. */
export function enrolErrorMessage(err: unknown, phase: EnrolPhase): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return THROTTLE_MESSAGE;
    if (err.status === 409) return "Two-factor is already on for this account. Sign in normally.";
    if (err.status === 401) {
      return "This enrolment link is invalid or has expired (it lasts 10 minutes). Go back and sign in again.";
    }
    if (err.status === 403 && err.code === "sso_required") return SSO_REQUIRED_MESSAGE;
    if (err.status === 400 && phase === "verify") {
      return "That code did not match. Check that your authenticator app shows this account, wait for the next code, and try again.";
    }
  }
  return `Something went wrong. Please try again${ref(err)}.`;
}

/** True when the failure means the token or session is unusable, so retrying the same screen cannot help. */
export function isDeadEnd(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 409);
}

// ---------------------------------------------------------------- SSO

/** Plain text per stable callback code. Unknown codes get the generic sentence (never echo URL text). */
export function ssoFailureMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return Object.prototype.hasOwnProperty.call(SSO_FAILURES, code)
    ? SSO_FAILURES[code as keyof typeof SSO_FAILURES]
    : SSO_FAILURES.server_error;
}

export type SsoResult =
  | { kind: "none" }
  | { kind: "verified" }
  | { kind: "error"; code: string; message: string };

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Callback outcomes: `?sso_error=<code>` (failure) or `?sso=verified` (owner's test sign-in succeeded). */
export function parseSsoResult(sp: { sso_error?: string | string[]; sso?: string | string[] }): SsoResult {
  const err = first(sp.sso_error);
  if (err) {
    const known = Object.prototype.hasOwnProperty.call(SSO_FAILURES, err);
    const code = known ? err : "server_error";
    return { kind: "error", code, message: ssoFailureMessage(code) ?? SSO_FAILURES.server_error };
  }
  if (first(sp.sso) === "verified") return { kind: "verified" };
  return { kind: "none" };
}

export const ORG_SLUG_MESSAGE = "Enter your organisation name as it appears in your web address: 2 to 80 lowercase letters, digits or dashes.";

/** Lowercases and trims; the API accepts ^[a-z0-9-]{2,80}$ only. Returns null when it would be refused. */
export function normalizeOrgSlug(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  return /^[a-z0-9-]{2,80}$/.test(s) ? s : null;
}

/** GET {apiBase}/auth/sso/start?org=..&returnTo=.. (a browser navigation, not a fetch). */
export function buildSsoStartUrl(apiBase: string, org: string, next: string): string {
  const q = new URLSearchParams({ org });
  const returnTo = safeReturnTo(next);
  if (returnTo !== "/") q.set("returnTo", returnTo);
  return `${apiBase.replace(/\/+$/, "")}/auth/sso/start?${q.toString()}`;
}
