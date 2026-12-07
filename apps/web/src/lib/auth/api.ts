// Calls for the second-step sign-in pages. Only endpoints that exist in apps/api:
//   POST /auth/login                      (password step; may answer mfa_required or mfa_enrolment_required)
//   POST /auth/mfa/login                  (second step, existing mfaLogin in ../auth-api)
//   POST /auth/mfa-enrol/start | /verify  (enrolment BEFORE a session; authenticated by the enrol token in the body)
//   POST /auth/mfa/enroll/start | /verify (enrolment WITH a session, used after a 403 mfa_enrolment_required)
import type { LoginRequest, MfaEnrollStartResponse, MfaEnrollVerifyResponse } from "@audit/shared";
import { apiFetch } from "../api-client";
import { ensureCsrf, mfaEnrollStart, mfaEnrollVerify } from "../auth-api";

export type PasswordStepResult =
  | { status: "ok" }
  | { status: "mfa_required"; challenge: string }
  | { status: "mfa_enrolment_required"; enrolToken: string };

/** Pure: classify the body of POST /auth/login. Unknown shapes count as signed in only when status is 'ok' or absent. */
export function classifyLoginBody(res: unknown): PasswordStepResult {
  if (res && typeof res === "object") {
    const r = res as { status?: unknown; challenge?: unknown; enrolToken?: unknown };
    if (r.status === "mfa_required" && typeof r.challenge === "string") {
      return { status: "mfa_required", challenge: r.challenge };
    }
    if (r.status === "mfa_enrolment_required" && typeof r.enrolToken === "string") {
      return { status: "mfa_enrolment_required", enrolToken: r.enrolToken };
    }
  }
  return { status: "ok" };
}

export async function passwordStep(input: LoginRequest): Promise<PasswordStepResult> {
  await ensureCsrf();
  return classifyLoginBody(await apiFetch<unknown>("/auth/login", { method: "POST", body: input }));
}

export async function enrolStartWithToken(enrolToken: string): Promise<MfaEnrollStartResponse> {
  await ensureCsrf();
  return apiFetch<MfaEnrollStartResponse>("/auth/mfa-enrol/start", { method: "POST", body: { enrolToken } });
}

export type EnrolVerifyResult = MfaEnrollVerifyResponse & { status?: "ok"; role?: "owner" | "member" };

export async function enrolVerifyWithToken(enrolToken: string, code: string): Promise<EnrolVerifyResult> {
  await ensureCsrf();
  return apiFetch<EnrolVerifyResult>("/auth/mfa-enrol/verify", { method: "POST", body: { enrolToken, code } });
}

/** Session mode (no token): the session cookie is the credential. */
export const enrolStartWithSession = (): Promise<MfaEnrollStartResponse> => mfaEnrollStart();
export const enrolVerifyWithSession = (code: string): Promise<MfaEnrollVerifyResponse> => mfaEnrollVerify(code);
