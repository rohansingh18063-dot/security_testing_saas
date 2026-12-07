import { describe, expect, it } from "vitest";
import type { SupportGrantDto } from "@audit/shared";
import { MAX_HOURS, canRevoke, countdown, describeAction, effectiveState, isUsable, splitGrants, validateHours } from "./logic";

const NOW = Date.parse("2026-01-01T12:00:00Z");
const g = (over: object) => ({ id: "1", scopes: ["audit_metadata"], reason: "r", ticketRef: null, staffId: null, createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-02T00:00:00Z", revokedAt: null, state: "active", ...over }) as SupportGrantDto;

describe("duration limits", () => {
  it("accepts 1 and 168", () => { expect(validateHours("1")).toBeNull(); expect(validateHours("168")).toBeNull(); expect(MAX_HOURS).toBe(168); });
  it("rejects 0, 169, decimals, blanks", () => {
    for (const v of ["0", "169", "1.5", "", "abc", "-3"]) expect(validateHours(v)).not.toBeNull();
  });
});
describe("revoke confirm", () => {
  it("needs the exact phrase", () => { expect(canRevoke("")).toBe(false); expect(canRevoke("revoke")).toBe(false); expect(canRevoke("REVOKE ACCESS")).toBe(true); });
});
describe("expired display", () => {
  it("server-active but past end time is expired and unusable", () => {
    const x = g({ expiresAt: "2026-01-01T11:00:00Z" });
    expect(effectiveState(x, NOW)).toBe("expired"); expect(isUsable(x, NOW)).toBe(false); expect(countdown(x.expiresAt, NOW)).toBe("ended");
  });
  it("revoked wins and active is usable", () => {
    expect(effectiveState(g({ revokedAt: "2026-01-01T10:00:00Z" }), NOW)).toBe("revoked");
    expect(isUsable(g({}), NOW)).toBe(true);
  });
  it("splits active from history", () => {
    const s = splitGrants([g({ id: "a" }), g({ id: "b", state: "expired" })], NOW);
    expect(s.active.map((x) => x.id)).toEqual(["a"]); expect(s.history.map((x) => x.id)).toEqual(["b"]);
  });
  it("countdown formats", () => { expect(countdown("2026-01-02T00:00:00Z", NOW)).toBe("12h 0m left"); });
  it("describes refused actions", () => {
    expect(describeAction({ id: "1", grantId: null, staffId: "s", scope: "x", action: "read", resourceType: null, resourceId: null, outcome: "denied", denialReason: "expired", createdAt: "" })).toBe("read (refused: expired)");
  });
});
