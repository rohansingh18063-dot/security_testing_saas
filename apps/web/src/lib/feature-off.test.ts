import { describe, expect, it } from "vitest";
import { ApiError } from "./api-client";
import { FEATURE_OFF_CODES, isFeatureOffApiError, queryRetry } from "./feature-off";

describe("isFeatureOffApiError", () => {
  it("is true for the 503 codes the server answers while a feature is off", () => {
    for (const code of ["ai_disabled", "github_not_configured", "feature_disabled", "live_scan_disabled"]) {
      expect(isFeatureOffApiError(new ApiError(503, code, "off"))).toBe(true);
    }
  });
  it("accepts billing's 404 feature_disabled and the explain route's 409 ai_disabled", () => {
    expect(isFeatureOffApiError(new ApiError(404, "feature_disabled", "off"))).toBe(true);
    expect(isFeatureOffApiError(new ApiError(409, "ai_disabled", "off"))).toBe(true);
  });
  it("is false for a real fault or an unknown code", () => {
    expect(isFeatureOffApiError(new ApiError(503, "internal_error", "x"))).toBe(false);
    expect(isFeatureOffApiError(new ApiError(404, "not_found", "x"))).toBe(false);
    expect(isFeatureOffApiError(new ApiError(404, "ai_disabled", "x"))).toBe(false);
    expect(isFeatureOffApiError(new Error("ai_disabled"))).toBe(false);
    expect(FEATURE_OFF_CODES.has("ai_disabled")).toBe(true);
  });
});

describe("queryRetry (default for every query)", () => {
  it("never retries a feature that is off or an auth failure", () => {
    expect(queryRetry(0, new ApiError(503, "github_not_configured", "off"))).toBe(false);
    expect(queryRetry(0, new ApiError(503, "ai_disabled", "off"))).toBe(false);
    expect(queryRetry(0, new ApiError(401, "unauthorized", "x"))).toBe(false);
    expect(queryRetry(0, new ApiError(403, "forbidden", "x"))).toBe(false);
  });
  it("still retries other errors once", () => {
    expect(queryRetry(0, new ApiError(503, "internal_error", "x"))).toBe(true);
    expect(queryRetry(1, new ApiError(503, "internal_error", "x"))).toBe(false);
  });
});
