// A server feature that is switched off answers 503 (or 404 feature_disabled for billing) with a stable code, by design.
// That is a normal "feature is off" state, not a fault: never retry it and show the honest "off" wording.
import { ApiError } from "./api-client";

export const FEATURE_OFF_CODES: ReadonlySet<string> = new Set([
  "ai_disabled",
  "github_not_configured",
  "feature_disabled",
  "live_scan_disabled",
  "remediation_write_disabled",
  "mode_b_disabled",
  "notifications_not_configured",
]);

/** True for the "feature is switched off on this server" answers (503 with a known code; 404 feature_disabled). */
export function isFeatureOffApiError(e: unknown): boolean {
  if (!(e instanceof ApiError) || !FEATURE_OFF_CODES.has(e.code)) return false;
  return e.status === 503 || e.status === 409 || (e.status === 404 && e.code === "feature_disabled");
}

/** React Query retry rule: no retry for auth failures or a feature that is off; other errors retry once. */
export function queryRetry(count: number, e: unknown): boolean {
  if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return false;
  if (isFeatureOffApiError(e)) return false;
  return count < 1;
}

export function featureOffError(code: "ai_disabled" | "github_not_configured"): ApiError {
  return new ApiError(503, code, code === "ai_disabled" ? "AI features are switched off on this server." : "GitHub integration is not configured");
}
