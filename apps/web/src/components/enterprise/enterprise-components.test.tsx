// Written, not yet run. Uses react-dom/server like the existing MaskedValue test (no DOM library).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RoleEditor } from "./RoleEditor";
import { ConfirmDialog, ENTERPRISE_LINKS, FlagOffNotice, NoAccessNotice, OneTimeSecret, QueryBoundary, SecretField, UnavailableNotice } from "./ui";

// Obviously fake.
const FAKE_SECRET = "FAKE-NOT-REAL-client-secret-0001";

describe("SecretField (write-only)", () => {
  it("never renders a stored secret: only a status line when one is saved", () => {
    const html = renderToStaticMarkup(<SecretField id="s" label="Client secret" isSet value="" onChange={() => undefined} />);
    expect(html).toContain("secret saved");
    expect(html).toContain('type="password"');
    expect(html).not.toContain(FAKE_SECRET);
    expect(html).not.toMatch(/value="[^"]+"/);
  });
  it("uses a non-autofilling password input", () => {
    const html = renderToStaticMarkup(<SecretField id="s" label="Client secret" isSet={false} value="" onChange={() => undefined} />);
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain("no secret saved");
  });
});

describe("ConfirmDialog", () => {
  const render = (open: boolean) =>
    renderToStaticMarkup(
      <ConfirmDialog open={open} title="Revoke?" phrase="REVOKE KEY" confirmLabel="Revoke key" onConfirm={vi.fn()} onCancel={vi.fn()}>
        <p>Careful.</p>
      </ConfirmDialog>,
    );
  it("renders nothing while closed", () => expect(render(false)).toBe(""));
  it("starts with the confirm button disabled and names the phrase to type", () => {
    const html = render(true);
    expect(html).toContain("REVOKE KEY");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Revoke key<\/button>/);
  });
});

describe("OneTimeSecret", () => {
  it("shows the secret with a warning that it will not be shown again", () => {
    const html = renderToStaticMarkup(<OneTimeSecret secret={FAKE_SECRET} onDismiss={() => undefined} />);
    expect(html).toContain(FAKE_SECRET);
    expect(html).toContain("will not see it again");
  });
});

describe("notices", () => {
  it("flag-off says the feature is off", () => expect(renderToStaticMarkup(<FlagOffNotice feature="AI features" />)).toContain("AI features is switched off"));
  it("unavailable names the gap and says nothing can be changed", () => {
    const html = renderToStaticMarkup(<UnavailableNotice feature="Rotating your key" />);
    expect(html).toContain("Rotating your key is not available yet");
    expect(html).not.toContain("<button");
  });
  it("no-access names what is blocked", () => expect(renderToStaticMarkup(<NoAccessNotice what="keys" />)).toContain("You do not have access to keys"));
});

describe("QueryBoundary", () => {
  const q = (error: unknown) => ({ isPending: false, error, data: undefined, refetch: () => undefined });
  it("shows no-access for 403 and switched-off for 503 ai_disabled", () => {
    const a = renderToStaticMarkup(<QueryBoundary query={q({ status: 403, code: "forbidden" })} label="x" forbiddenWhat="keys">{() => null}</QueryBoundary>);
    expect(a).toContain("do not have access");
    const b = renderToStaticMarkup(<QueryBoundary query={q({ status: 503, code: "ai_disabled" })} label="x" featureName="AI features">{() => null}</QueryBoundary>);
    expect(b).toContain("switched off");
  });
  it("shows loading while pending", () => {
    const html = renderToStaticMarkup(<QueryBoundary query={{ isPending: true, error: null, data: undefined, refetch: () => undefined }} label="keys">{() => null}</QueryBoundary>);
    expect(html).toContain("Loading keys");
  });
});

describe("navigation", () => {
  it("has no compliance link (that page is intentionally not built)", () => {
    expect(ENTERPRISE_LINKS.some((l) => l.href.includes("compliance"))).toBe(false);
    expect(ENTERPRISE_LINKS).toHaveLength(9);
  });
});

describe("RoleEditor", () => {
  const catalogue = [
    { id: "projects.read", group: "projects", label: "View projects", description: "See projects.", ownerOnly: false },
    { id: "roles.manage", group: "organisation", label: "Manage custom roles", description: "Edit roles.", ownerOnly: false },
    { id: "sso.enforce", group: "security", label: "Enforce single sign-on", description: "Turn off passwords.", ownerOnly: true },
  ] as const;
  const html = renderToStaticMarkup(
    <RoleEditor initial={{ name: "", description: "", permissions: [] }} catalogue={catalogue} grantable={new Set(["projects.read"])} onSave={vi.fn()} onCancel={vi.fn()} />,
  );
  it("disables owner-only permissions and ones the actor lacks, and says why", () => {
    expect(html).toContain("Owner only. It cannot be put in a custom role.");
    expect(html).toContain("You do not hold this permission");
    expect((html.match(/disabled=""/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it("leaves a held permission enabled", () => {
    // Three permission checkboxes, two disabled (roles.manage not held, sso.enforce owner-only), one enabled.
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(3);
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
  });
});
