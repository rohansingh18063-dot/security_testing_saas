// Typed fetch wrapper for the API (Doc 07). All calls send the session cookie
// and, on non-GET, the double-submit CSRF header.
import { mfaEnrolRedirectTarget } from "./auth/flow";

// Includes the /v1 prefix (API contract). Paths below are relative to it.
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

export const CSRF_COOKIE = "audit_csrf";
export const CSRF_HEADER = "x-csrf-token";

/** API error envelope: { error: { code, message, request_id } }. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    /** Stable machine-readable code from the API (e.g. "invalid_credentials"). */
    public readonly code: string,
    message: string,
    /** Shown to users with the error so support can trace it (Doc 09 ErrorState). */
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

/** Reads the (non-HttpOnly) CSRF cookie; undefined on the server or when absent. */
export function readCsrfToken(): string | undefined {
  if (typeof document === "undefined") return undefined;
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === CSRF_COOKIE) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

let mfaRedirecting = false;

/** Org requires two-factor and this member has none: any guarded call answers 403 mfa_enrolment_required. Browser only. */
function redirectToMfaEnrol(): void {
  if (typeof window === "undefined" || mfaRedirecting) return;
  const target = mfaEnrolRedirectTarget(window.location);
  if (target === null) return;
  mfaRedirecting = true;
  window.location.assign(target);
}

/** Test hook: lets a test run the redirect more than once in one module instance. */
export function resetMfaRedirectGuard(): void {
  mfaRedirecting = false;
}

export async function apiFetch<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const csrf = readCsrfToken();
    if (csrf) headers[CSRF_HEADER] = csrf;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    credentials: "include", // session cookie
    signal: opts.signal,
  });

  if (!res.ok) {
    // Never log request/response bodies (may hold credentials). Surface only
    // the envelope fields; never stack traces.
    let code = "unknown_error";
    let message = res.statusText || "Request failed";
    let requestId = res.headers.get("x-request-id") ?? undefined;
    try {
      const data = (await res.json()) as {
        error?: { code?: unknown; message?: unknown; request_id?: unknown };
      };
      if (typeof data.error?.code === "string") code = data.error.code;
      if (typeof data.error?.message === "string") message = data.error.message;
      if (typeof data.error?.request_id === "string") requestId = data.error.request_id;
    } catch {
      // Non-JSON error body: keep the defaults.
    }
    if (res.status === 403 && code === "mfa_enrolment_required") redirectToMfaEnrol();
    throw new ApiError(res.status, code, message, requestId);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
