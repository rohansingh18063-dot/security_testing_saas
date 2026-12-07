import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, resetMfaRedirectGuard } from "./api-client";

function errBody(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { code, message: "m" } }), { status, headers: { "content-type": "application/json" } });
}

let assign: ReturnType<typeof vi.fn>;
function setLocation(pathname: string, search = "") {
  assign = vi.fn();
  vi.stubGlobal("window", { location: { pathname, search, assign } });
}

beforeEach(() => resetMfaRedirectGuard());
afterEach(() => vi.unstubAllGlobals());

describe("apiFetch mfa_enrolment_required", () => {
  it("sends the browser to /login/mfa-enrol with a same-origin next, no secret, and still throws the ApiError", async () => {
    setLocation("/findings", "?sev=high");
    vi.stubGlobal("fetch", vi.fn(async () => errBody(403, "mfa_enrolment_required")));
    await expect(apiFetch("/projects")).rejects.toBeInstanceOf(ApiError);
    expect(assign).toHaveBeenCalledTimes(1);
    const target = assign.mock.calls[0]![0] as string;
    expect(target.startsWith("/login/mfa-enrol")).toBe(true);
    expect(decodeURIComponent(target)).toContain("next=/findings?sev=high");
    expect(target).not.toMatch(/token|challenge|secret/);
  });
  it("redirects once even when several calls fail together", async () => {
    setLocation("/projects");
    vi.stubGlobal("fetch", vi.fn(async () => errBody(403, "mfa_enrolment_required")));
    await Promise.allSettled([apiFetch("/a"), apiFetch("/b"), apiFetch("/c")]);
    expect(assign).toHaveBeenCalledTimes(1);
  });
  it("does not redirect from a /login page (no loop)", async () => {
    setLocation("/login/mfa-enrol");
    vi.stubGlobal("fetch", vi.fn(async () => errBody(403, "mfa_enrolment_required")));
    await expect(apiFetch("/me")).rejects.toBeInstanceOf(ApiError);
    expect(assign).not.toHaveBeenCalled();
  });
  it("ignores other 403 codes and other statuses", async () => {
    setLocation("/projects");
    vi.stubGlobal("fetch", vi.fn(async () => errBody(403, "forbidden")));
    await expect(apiFetch("/x")).rejects.toBeInstanceOf(ApiError);
    vi.stubGlobal("fetch", vi.fn(async () => errBody(401, "mfa_enrolment_required")));
    await expect(apiFetch("/x")).rejects.toBeInstanceOf(ApiError);
    expect(assign).not.toHaveBeenCalled();
  });
  it("does nothing on the server (no window)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => errBody(403, "mfa_enrolment_required")));
    await expect(apiFetch("/x")).rejects.toBeInstanceOf(ApiError);
  });
});
