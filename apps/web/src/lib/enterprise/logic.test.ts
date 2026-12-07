// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  CONFIRM,
  canEnforceSso,
  grantablePermissionIds,
  hasPermission,
  isAiDisabledError,
  isConfirmed,
  isFeatureOffError,
  isForbiddenError,
  memberRoleValue,
  parseAllowedDomains,
  parseMemberRoleValue,
  safeHttpsUrl,
  stripSecretFields,
  validateByokDraft,
  validateCron,
  validateDestinationDraft,
  validateEndpointDraft,
  validateGraceDays,
  validateGrantDraft,
  validateRoleDraft,
  validateSso,
  validateWebhookUrl,
  emptySsoForm,
} from "./logic";
import type { PermissionDef } from "./types";

const CAT: PermissionDef[] = [
  { id: "projects.read", group: "projects", label: "View projects", description: "d", ownerOnly: false },
  { id: "roles.manage", group: "organisation", label: "Manage roles", description: "d", ownerOnly: false },
  { id: "sso.enforce", group: "security", label: "Enforce", description: "d", ownerOnly: true },
];

describe("stripSecretFields", () => {
  it("drops secret-like string fields at any depth but keeps boolean flags", () => {
    const out = stripSecretFields({
      issuer: "https://idp.example.test",
      clientSecret: "FAKE-NOT-REAL-secret-1",
      hasClientSecret: true,
      nested: [{ signingSecret: "FAKE-2", password: "FAKE-3", ok: 1 }],
    });
    expect(JSON.stringify(out)).not.toContain("FAKE");
    expect(out).toMatchObject({ hasClientSecret: true, issuer: "https://idp.example.test" });
  });
});

describe("dangerous actions need the exact phrase", () => {
  it.each(Object.values(CONFIRM))("%s", (phrase) => {
    expect(isConfirmed("", phrase)).toBe(false);
    expect(isConfirmed(phrase.toLowerCase(), phrase)).toBe(false);
    expect(isConfirmed(`${phrase} please`, phrase)).toBe(false);
    expect(isConfirmed(` ${phrase} `, phrase)).toBe(true);
  });
});

describe("error classification matches the API", () => {
  it("ai_disabled is 503, billing flag-off is 404 feature_disabled, 403 is no access", () => {
    expect(isAiDisabledError({ status: 503, code: "ai_disabled" })).toBe(true);
    expect(isAiDisabledError({ status: 503, code: "other" })).toBe(false);
    expect(isFeatureOffError({ status: 404, code: "feature_disabled" })).toBe(true);
    expect(isFeatureOffError({ status: 404, code: "notifications_not_configured" })).toBe(true);
    expect(isFeatureOffError({ status: 404, code: "not_found" })).toBe(false);
    expect(isForbiddenError({ status: 403, code: "forbidden" })).toBe(true);
    expect(isForbiddenError(null)).toBe(false);
  });
  it("unknown permissions count as not held", () => {
    expect(hasPermission(undefined, "sso.manage")).toBe(false);
    expect(hasPermission(["sso.manage"], "sso.manage")).toBe(true);
  });
});

describe("SSO rules", () => {
  const form = { ...emptySsoForm(), issuer: "https://idp.example.test", clientId: "abc", clientSecret: "FAKE-secret-0001", allowedDomainsText: "Example.com, example.com" };
  it("accepts a complete new config", () => expect(validateSso(form, null)).toEqual({}));
  it("requires https and a secret for a new config", () => {
    const e = validateSso({ ...form, issuer: "http://idp.example.test", clientSecret: "" }, null);
    expect(e.issuer).toBeTruthy();
    expect(e.clientSecret).toBeTruthy();
  });
  it("lets the secret stay empty only when issuer and client id are unchanged", () => {
    const saved = { hasClientSecret: true, issuer: "https://idp.example.test", clientId: "abc" };
    expect(validateSso({ ...form, clientSecret: "" }, saved)).toEqual({});
    expect(validateSso({ ...form, clientId: "other", clientSecret: "" }, saved).clientSecret).toBeTruthy();
  });
  it("normalises, de-duplicates and rejects bad domains", () => {
    expect(parseAllowedDomains("Example.com, example.com\n@b.org")).toEqual({ ok: true, domains: ["example.com", "b.org"] });
    expect(parseAllowedDomains("").ok).toBe(false);
    expect(parseAllowedDomains("not a domain!").ok).toBe(false);
    expect(parseAllowedDomains("*.example.com").ok).toBe(false);
  });
  it("enforcement needs a saved, enabled config with a passing test", () => {
    const base = { configured: true, enabled: true, verifiedAt: "2026-12-01T00:00:00Z", enforceSso: false };
    expect(canEnforceSso(base)).toBe(true);
    expect(canEnforceSso({ ...base, verifiedAt: null })).toBe(false);
    expect(canEnforceSso({ ...base, enabled: false })).toBe(false);
    expect(canEnforceSso({ ...base, enforceSso: true })).toBe(false);
    expect(canEnforceSso({ ...base, configured: false })).toBe(false);
  });
});

describe("two-factor grace days (0 to 30, as the API)", () => {
  it.each(["0", "7", "30"])("accepts %s", (v) => expect(validateGraceDays(v).ok).toBe(true));
  it.each(["", "-1", "31", "1.5", "abc"])("rejects %s", (v) => expect(validateGraceDays(v).ok).toBe(false));
});

describe("roles", () => {
  it("only offers permissions that are held and not owner-only", () => {
    expect([...grantablePermissionIds(CAT, ["projects.read", "sso.enforce"])]).toEqual(["projects.read"]);
  });
  it("validates a draft against the catalogue", () => {
    expect(validateRoleDraft({ name: "Viewer", description: "", permissions: ["projects.read"] }, CAT)).toBeNull();
    expect(validateRoleDraft({ name: "V", description: "", permissions: ["projects.read"] }, CAT)).toBeTruthy();
    expect(validateRoleDraft({ name: "<b>x</b>", description: "", permissions: ["projects.read"] }, CAT)).toBeTruthy();
    expect(validateRoleDraft({ name: "Viewer", description: "", permissions: [] }, CAT)).toBeTruthy();
    expect(validateRoleDraft({ name: "Viewer", description: "", permissions: ["nope"] }, CAT)).toBeTruthy();
    expect(validateRoleDraft({ name: "Viewer", description: "", permissions: ["sso.enforce"] }, CAT)).toMatch(/owner/i);
  });
  it("round-trips the member role select value", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(parseMemberRoleValue(memberRoleValue({ baseRole: "owner", customRoleId: null }))).toEqual({ baseRole: "owner", customRoleId: null });
    expect(parseMemberRoleValue(memberRoleValue({ baseRole: "member", customRoleId: null }))).toEqual({ baseRole: "member", customRoleId: null });
    expect(parseMemberRoleValue(memberRoleValue({ baseRole: "member", customRoleId: id }))).toEqual({ baseRole: "member", customRoleId: id });
    expect(parseMemberRoleValue("member:not-a-uuid")).toBeNull();
  });
});

describe("keys and endpoints", () => {
  it("byok ref and key follow the shared patterns", () => {
    expect(validateByokDraft({ ref: "ref:acme/anthropic-key", secret: "FAKE-NOT-REAL-key-00001" })).toEqual({});
    expect(validateByokDraft({ ref: "acme", secret: "short" })).toEqual({ ref: expect.any(String), secret: expect.any(String) });
    expect(validateByokDraft({ ref: "ref:acme/k", secret: "has space in it 12345" }).secret).toBeTruthy();
  });
  it("endpoint address must be https without credentials or query", () => {
    expect(validateEndpointDraft({ name: "my-llm", baseUrl: "https://llm.example.test/v1", model: "m" })).toEqual({});
    expect(validateEndpointDraft({ name: "my-llm", baseUrl: "http://llm.example.test", model: "m" }).baseUrl).toBeTruthy();
    expect(validateEndpointDraft({ name: "my-llm", baseUrl: "https://u:p@llm.example.test", model: "m" }).baseUrl).toBeTruthy();
    expect(validateEndpointDraft({ name: "my-llm", baseUrl: "https://llm.example.test/?k=1", model: "m" }).baseUrl).toBeTruthy();
    expect(validateEndpointDraft({ name: "X", baseUrl: "https://a.test", model: "" })).toMatchObject({ name: expect.any(String), model: expect.any(String) });
  });
});

describe("notification destinations", () => {
  it.each(["http://hooks.example.test", "https://localhost/x", "https://10.0.0.5/x", "https://169.254.169.254/", "https://192.168.1.1", "https://172.20.0.1", "nonsense"])("refuses %s", (u) => {
    expect(validateWebhookUrl(u)).not.toBeNull();
  });
  it("accepts a public https address", () => expect(validateWebhookUrl("https://hooks.example.test/audit")).toBeNull());
  it("validates a whole draft", () => {
    expect(validateDestinationDraft({ kind: "webhook", label: "Ops", target: "https://hooks.example.test/a", eventKinds: ["audit.finished"] })).toBeNull();
    expect(validateDestinationDraft({ kind: "email", label: "Ops", target: "nope", eventKinds: ["audit.finished"] })).toBeTruthy();
    expect(validateDestinationDraft({ kind: "email", label: "Ops", target: "a@b.test", eventKinds: [] })).toBeTruthy();
    expect(validateDestinationDraft({ kind: "email", label: "", target: "a@b.test", eventKinds: ["audit.finished"] })).toBeTruthy();
  });
});

describe("monitoring schedule", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("accepts a daily schedule", () => expect(validateCron("0 3 * * *", 60, now)).toBeNull());
  it("rejects bad grammar and runs closer than the plan allows", () => {
    expect(validateCron("every day", 60, now)).toBeTruthy();
    expect(validateCron("*/5 * * * *", 60, now)).toMatch(/at least 60 minutes/);
    // A daily run is 1440 minutes apart: fine for a 1440 minimum, too close for a 2880 minimum.
    expect(validateCron("0 3 * * *", 1440, now)).toBeNull();
    expect(validateCron("0 3 * * *", 1440 * 2, now)).toMatch(/at least 2880 minutes/);
  });
});

describe("support grant", () => {
  const ok = { scopes: ["audit_metadata"], hoursRaw: "24", reason: "Audit failed twice, please look", ticketRef: "", staffId: "" };
  it("accepts a valid draft", () => expect(validateGrantDraft(ok)).toBeNull());
  it("enforces scopes, reason length and 1 to 168 hours", () => {
    expect(validateGrantDraft({ ...ok, scopes: [] })).toBeTruthy();
    expect(validateGrantDraft({ ...ok, reason: "short" })).toBeTruthy();
    expect(validateGrantDraft({ ...ok, hoursRaw: "0" })).toBeTruthy();
    expect(validateGrantDraft({ ...ok, hoursRaw: "169" })).toBeTruthy();
    expect(validateGrantDraft({ ...ok, hoursRaw: "168" })).toBeNull();
    expect(validateGrantDraft({ ...ok, staffId: "bad name!" })).toBeTruthy();
  });
});

describe("safeHttpsUrl", () => {
  it("only passes https", () => {
    expect(safeHttpsUrl("https://a.test/x")).toBe("https://a.test/x");
    expect(safeHttpsUrl("http://a.test")).toBeNull();
    expect(safeHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpsUrl(null)).toBeNull();
  });
});
