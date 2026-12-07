import { ApiError } from "@/lib/api-client";
import { isFeatureOffApiError } from "@/lib/feature-off";

/** The API answers 503 ai_disabled while FEATURE_AI_ENABLED is off (contract: AI off by default). */
export function isAiDisabledError(e: unknown): boolean {
  // 3a routes answer 503 ai_disabled; 3c's explain route answers 409 ai_disabled (reviewer: accept both).
  return e instanceof ApiError && (e.status === 503 || e.status === 409) && e.code === "ai_disabled";
}

export function isNotFoundError(e: unknown): boolean {
  return e instanceof ApiError && e.status === 404;
}

/** React Query retry rule: never retry answers that will not change by retrying. */
export function shouldRetry(failureCount: number, e: unknown): boolean {
  if (e instanceof ApiError && [400, 401, 403, 404, 409, 422, 503].includes(e.status)) return false;
  if (isFeatureOffApiError(e)) return false;
  return failureCount < 2;
}
