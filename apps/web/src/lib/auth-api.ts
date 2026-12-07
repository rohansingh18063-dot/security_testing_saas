import type { MeResponse, SignupRequest } from "@audit/shared";
import { apiFetch, readCsrfToken } from "./api-client";

// MFA wire types mirror the contract in docs (mfa-api.ts, owner api-mfa). They
// are declared locally so the web builds before the shared file is re-exported;
// the integrator may swap these for imports from "@audit/shared".
export interface MfaStatus {
  enabled: boolean;
}
export interface MfaEnrollStart {
  otpauthUri: string;
  secretBase32: string;
}
export interface MfaEnrollVerify {
  recoveryCodes: string[];
}

/** Issues the audit_csrf cookie if we do not have one yet (GET /auth/csrf). */
export async function ensureCsrf(): Promise<void> {
  if (readCsrfToken()) return;
  await apiFetch<unknown>("/auth/csrf");
}

export async function signup(input: SignupRequest): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>("/auth/signup", { method: "POST", body: input });
}

/** Second login step: exactly one of code / recoveryCode. Sets the session cookie. */
export async function mfaLogin(
  input: { challenge: string; code: string } | { challenge: string; recoveryCode: string },
): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>("/auth/mfa/login", { method: "POST", body: input });
}

export function getMfaStatus(signal?: AbortSignal): Promise<MfaStatus> {
  return apiFetch<MfaStatus>("/auth/mfa/status", { signal });
}

export async function mfaEnrollStart(): Promise<MfaEnrollStart> {
  await ensureCsrf();
  return apiFetch<MfaEnrollStart>("/auth/mfa/enroll/start", { method: "POST" });
}

export async function mfaEnrollVerify(code: string): Promise<MfaEnrollVerify> {
  await ensureCsrf();
  return apiFetch<MfaEnrollVerify>("/auth/mfa/enroll/verify", { method: "POST", body: { code } });
}

export async function mfaRegenerateRecovery(code: string): Promise<MfaEnrollVerify> {
  await ensureCsrf();
  // Response shape assumed to match enroll/verify ({ recoveryCodes }); see the integration note.
  return apiFetch<MfaEnrollVerify>("/auth/mfa/recovery/regenerate", { method: "POST", body: { code } });
}

export async function mfaDisable(code: string): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>("/auth/mfa/disable", { method: "POST", body: { code } });
}

export async function logout(): Promise<void> {
  await ensureCsrf();
  await apiFetch<void>("/auth/logout", { method: "POST" });
}

export function getMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiFetch<MeResponse>("/me", { signal });
}
