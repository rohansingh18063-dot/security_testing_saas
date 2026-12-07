import { describe, expect, it } from "vitest";
import { ApiError } from "../api-client";
import { classifyLoginBody } from "./api";
import {
  buildAuthFragment,
  buildSsoStartUrl,
  enrolErrorMessage,
  isDeadEnd,
  isMfaEnrolmentRequired,
  isSsoRequired,
  mfaEnrolUrl,
  mfaLoginErrorMessage,
  normalizeOrgSlug,
  parseAuthFragment,
  parseSsoResult,
  ssoFailureMessage,
  SSO_REQUIRED_MESSAGE,
  THROTTLE_MESSAGE,
} from "./flow";
import { SecretHolder } from "./secret-holder";
import { isValidTotpCode, normalizeTotpInput } from "../../components/auth/mfa/format";

const TOK = "t".repeat(40);

describe("code input validation", () => {
  it("keeps digits only, max 6, and accepts exactly six", () => {
    expect(normalizeTotpInput("123 456")).toBe("123456");
    expect(normalizeTotpInput("12a3-4567890")).toBe("123456");
    expect(isValidTotpCode("123456")).toBe(true);
    expect(isValidTotpCode("12345")).toBe(false);
    expect(isValidTotpCode("1234567")).toBe(false);
    expect(isValidTotpCode("12345a")).toBe(false);
  });
});

describe("parseAuthFragment", () => {
  it("reads challenge, token and a safe next from the fragment", () => {
    const f = parseAuthFragment(`#challenge=${TOK}&next=${encodeURIComponent("/audits?x=1")}`);
    expect(f).toEqual({ challenge: TOK, token: undefined, next: "/audits?x=1" });
    expect(parseAuthFragment(`#token=${TOK}`).token).toBe(TOK);
  });
  it("rejects open redirects, auth-page loops and junk values", () => {
    expect(parseAuthFragment(`#challenge=${TOK}&next=//evil.com`).next).toBe("/");
    expect(parseAuthFragment(`#challenge=${TOK}&next=https://evil.com`).next).toBe("/");
    expect(parseAuthFragment(`#challenge=${TOK}&next=/login/mfa`).next).toBe("/");
    expect(parseAuthFragment("#challenge=short").challenge).toBeUndefined();
    expect(parseAuthFragment("").challenge).toBeUndefined();
  });
  it("round-trips through buildAuthFragment and puts nothing in a query string", () => {
    const url = mfaEnrolUrl({ token: TOK, next: "/audits" });
    expect(url.startsWith("/login/mfa-enrol#")).toBe(true);
    expect(url).not.toContain("?");
    expect(parseAuthFragment(url.slice(url.indexOf("#")))).toMatchObject({ token: TOK, next: "/audits" });
    expect(buildAuthFragment({ challenge: TOK })).toBe(`#challenge=${TOK}`);
    expect(mfaEnrolUrl({ next: "/audits" })).toBe("/login/mfa-enrol");
  });
});

describe("redirect classification of the password step", () => {
  it("maps ok, mfa_required and mfa_enrolment_required", () => {
    expect(classifyLoginBody({ status: "ok", userId: "u" })).toEqual({ status: "ok" });
    expect(classifyLoginBody({ status: "mfa_required", challenge: TOK })).toEqual({ status: "mfa_required", challenge: TOK });
    expect(classifyLoginBody({ status: "mfa_enrolment_required", enrolToken: TOK })).toEqual({
      status: "mfa_enrolment_required",
      enrolToken: TOK,
    });
  });
  it("does not treat a malformed MFA body as an enrolment or challenge", () => {
    expect(classifyLoginBody({ status: "mfa_required" })).toEqual({ status: "ok" });
    expect(classifyLoginBody({ status: "mfa_enrolment_required", enrolToken: 5 })).toEqual({ status: "ok" });
  });
  it("detects 403 mfa_enrolment_required and sso_required only with status 403", () => {
    expect(isMfaEnrolmentRequired(new ApiError(403, "mfa_enrolment_required", "x"))).toBe(true);
    expect(isMfaEnrolmentRequired(new ApiError(401, "mfa_enrolment_required", "x"))).toBe(false);
    expect(isMfaEnrolmentRequired(new Error("x"))).toBe(false);
    expect(isSsoRequired(new ApiError(403, "sso_required", "x"))).toBe(true);
    expect(isSsoRequired(new ApiError(403, "forbidden", "x"))).toBe(false);
  });
});

describe("honest error states", () => {
  it("throttle copy for 429 on both steps", () => {
    expect(mfaLoginErrorMessage(new ApiError(429, "too_many", "x"))).toBe(THROTTLE_MESSAGE);
    expect(enrolErrorMessage(new ApiError(429, "too_many", "x"), "verify")).toBe(THROTTLE_MESSAGE);
    expect(THROTTLE_MESSAGE).toMatch(/recovery code/);
  });
  it("wrong or expired code mentions the 5 minute window; recovery wording differs", () => {
    const e = new ApiError(401, "unauthorized", "x");
    expect(mfaLoginErrorMessage(e)).toMatch(/expired/);
    expect(mfaLoginErrorMessage(e, true)).toMatch(/recovery code/);
  });
  it("never echoes server text, includes the request id on unexpected errors", () => {
    const e = new ApiError(500, "internal_error", "SECRET stack", "req-9");
    const m = mfaLoginErrorMessage(e);
    expect(m).toContain("reference req-9");
    expect(m).not.toContain("SECRET");
    expect(mfaLoginErrorMessage(new TypeError("net"))).toBe("Something went wrong. Please try again.");
  });
  it("enrolment distinguishes expired token, already enrolled and wrong code", () => {
    expect(enrolErrorMessage(new ApiError(401, "u", "x"), "start")).toMatch(/expired/);
    expect(enrolErrorMessage(new ApiError(409, "already_enrolled", "x"), "verify")).toMatch(/already on/);
    expect(enrolErrorMessage(new ApiError(400, "bad_request", "x"), "verify")).toMatch(/did not match/);
    expect(enrolErrorMessage(new ApiError(403, "sso_required", "x"), "verify")).toBe(SSO_REQUIRED_MESSAGE);
    expect(isDeadEnd(new ApiError(401, "u", "x"))).toBe(true);
    expect(isDeadEnd(new ApiError(409, "c", "x"))).toBe(true);
    expect(isDeadEnd(new ApiError(400, "b", "x"))).toBe(false);
  });
});

describe("secret holder", () => {
  it("is empty after clear (what the unmount cleanup calls)", () => {
    const h = new SecretHolder();
    h.setSecret({ secretBase32: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP" });
    h.setRecoveryCodes(["a-b", "c-d"]);
    expect(h.isEmpty()).toBe(false);
    h.clear();
    expect(h.getSecret()).toBeNull();
    expect(h.getRecoveryCodes()).toBeNull();
    expect(h.isEmpty()).toBe(true);
  });
  it("copies inputs so later mutation of the caller's array does not leak into the holder", () => {
    const h = new SecretHolder();
    const codes = ["one"];
    h.setRecoveryCodes(codes);
    codes.push("two");
    expect(h.getRecoveryCodes()).toEqual(["one"]);
  });
});

describe("SSO", () => {
  it("covers every callback code and falls back for unknown ones", () => {
    expect(ssoFailureMessage("domain_not_allowed")).toMatch(/domain is not allowed/);
    expect(ssoFailureMessage("idp_error")).toMatch(/identity provider/);
    expect(ssoFailureMessage("<script>")).toBe("Something went wrong. Please try again.");
    expect(ssoFailureMessage(null)).toBeNull();
  });
  it("parses result states from the query", () => {
    expect(parseSsoResult({})).toEqual({ kind: "none" });
    expect(parseSsoResult({ sso: "verified" })).toEqual({ kind: "verified" });
    expect(parseSsoResult({ sso_error: "rate_limited" })).toMatchObject({ kind: "error", code: "rate_limited" });
    const bad = parseSsoResult({ sso_error: "constructor" });
    expect(bad).toMatchObject({ kind: "error", code: "server_error" });
    expect(parseSsoResult({ sso_error: ["state_invalid", "x"] })).toMatchObject({ code: "state_invalid" });
  });
  it("validates the org slug like the API (^[a-z0-9-]{2,80}$)", () => {
    expect(normalizeOrgSlug("  Acme-Co ")).toBe("acme-co");
    expect(normalizeOrgSlug("a")).toBeNull();
    expect(normalizeOrgSlug("acme.com")).toBeNull();
    expect(normalizeOrgSlug("a/../b")).toBeNull();
    expect(normalizeOrgSlug("x".repeat(81))).toBeNull();
  });
  it("builds the start URL with a safe returnTo", () => {
    expect(buildSsoStartUrl("http://api/v1/", "acme", "/")).toBe("http://api/v1/auth/sso/start?org=acme");
    expect(buildSsoStartUrl("http://api/v1", "acme", "/audits")).toBe("http://api/v1/auth/sso/start?org=acme&returnTo=%2Faudits");
    expect(buildSsoStartUrl("http://api/v1", "acme", "//evil.com")).toBe("http://api/v1/auth/sso/start?org=acme");
  });
});

import { mfaEnrolRedirectTarget } from "./flow";

describe("mfaEnrolRedirectTarget", () => {
  it("returns the enrol page with a safe next in the fragment", () => {
    expect(mfaEnrolRedirectTarget({ pathname: "/findings", search: "?a=1" })).toBe("/login/mfa-enrol#next=%2Ffindings%3Fa%3D1");
    expect(mfaEnrolRedirectTarget({ pathname: "/" })).toBe("/login/mfa-enrol");
  });
  it("returns null on login and signup pages", () => {
    expect(mfaEnrolRedirectTarget({ pathname: "/login" })).toBeNull();
    expect(mfaEnrolRedirectTarget({ pathname: "/login/mfa" })).toBeNull();
    expect(mfaEnrolRedirectTarget({ pathname: "/signup" })).toBeNull();
  });
  it("never lets an off-origin path through as next", () => {
    expect(mfaEnrolRedirectTarget({ pathname: "//evil.example", search: "" })).toBe("/login/mfa-enrol");
  });
});
