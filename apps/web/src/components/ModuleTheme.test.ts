import { describe, expect, it } from "vitest";
import { MODULES, getModule, matchModule } from "./ModuleTheme";

// Pure route-matching tests (written, not yet run).
describe("matchModule", () => {
  it("matches the root only exactly", () => {
    expect(matchModule("/")?.key).toBe("overview");
    expect(matchModule("/unknown")).toBeUndefined();
  });

  it("matches nested routes to their module", () => {
    expect(matchModule("/projects")?.key).toBe("projects");
    expect(matchModule("/projects/abc-123")?.key).toBe("projects");
    expect(matchModule("/settings/members")?.key).toBe("settings");
  });

  it("prefers the longest prefix", () => {
    expect(matchModule("/audits/new")?.key).toBe("new-audit");
    expect(matchModule("/audits/new/step-2")?.key).toBe("new-audit");
  });

  it("matches on whole segments only", () => {
    expect(matchModule("/projectsX")).toBeUndefined();
    expect(matchModule("/security-extra")).toBeUndefined();
  });

  it("ignores trailing slash, query and hash", () => {
    expect(matchModule("/findings/")?.key).toBe("findings");
    expect(matchModule("/findings?severity=high")?.key).toBe("findings");
    expect(matchModule("/findings#top")?.key).toBe("findings");
  });

  it("maps Phase 2 routes to their module", () => {
    expect(matchModule("/quality")?.key).toBe("architecture");
    expect(matchModule("/security/api")?.key).toBe("security");
    expect(matchModule("/security/database")?.key).toBe("security");
    expect(matchModule("/security/standards")?.key).toBe("security");
    expect(matchModule("/findings/suppressions")?.key).toBe("findings");
    expect(matchModule("/projects/new/github")?.key).toBe("projects");
  });

  it("maps Phase 3-7 routes to their module", () => {
    expect(matchModule("/remediation")?.key).toBe("fixes");
    expect(matchModule("/remediation/abc")?.key).toBe("fixes");
    expect(matchModule("/advisory/backup")?.key).toBe("architecture");
    expect(matchModule("/readiness")?.key).toBe("reports");
    expect(matchModule("/live-targets")?.key).toBe("performance");
    expect(matchModule("/ai")?.key).toBe("settings");
    expect(matchModule("/settings/billing")?.key).toBe("settings");
  });

  it("handles missing pathnames", () => {
    expect(matchModule(null)).toBeUndefined();
    expect(matchModule(undefined)).toBeUndefined();
    expect(matchModule("")).toBeUndefined();
  });
});

describe("MODULES", () => {
  it("has unique keys and hrefs", () => {
    expect(new Set(MODULES.map((m) => m.key)).size).toBe(MODULES.length);
    expect(new Set(MODULES.map((m) => m.href)).size).toBe(MODULES.length);
  });

  it("uses each module's colour token in its class strings", () => {
    for (const m of MODULES) {
      expect(m.chip).toContain(`${m.color}-`);
      expect(m.panel).toContain(`${m.color}-`);
      expect(m.accentText).toContain(`${m.color}-`);
    }
  });

  it("getModule throws for an unknown key", () => {
    expect(getModule("projects").label).toBe("Projects");
    expect(() => getModule("nope" as never)).toThrow();
  });
});
