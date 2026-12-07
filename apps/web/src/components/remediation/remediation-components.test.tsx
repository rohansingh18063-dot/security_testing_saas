// Written, not yet run. Uses react-dom/server so no DOM test library is needed.
// Relative imports only: the web vitest config has no "@" alias.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FAKE_SHA, makeGate, makePatch, makePr, makeStatus, makeVerification } from "../../lib/remediation/test-fixtures";
import { ApprovalForm } from "./ApprovalDialog";
import { DiffViewer } from "./DiffViewer";
import { GateBanners } from "./GateBanners";
import { PatchHistory } from "./PatchHistory";
import { PipelineBoard } from "./PipelineBoard";
import { PullRequestPanel } from "./PullRequestPanel";
import { VerificationBadge } from "./VerificationBadge";
import { VerificationPanel } from "./VerificationPanel";

const noop = () => {};
const formProps = {
  reason: "",
  reviewed: false,
  dependencyAck: false,
  extraPathAck: false,
  pending: false,
  onReason: noop,
  onReviewed: noop,
  onDependencyAck: noop,
  onExtraPathAck: noop,
  onSubmit: noop,
  onCancel: noop,
};

function submitTag(html: string): string {
  const m = /<button[^>]*data-testid="approve-submit"[^>]*>/.exec(html);
  if (!m) throw new Error("approve button not rendered");
  return m[0];
}

describe("verified badge", () => {
  it("never says Verified without evidence", () => {
    const html = renderToStaticMarkup(<VerificationBadge patch={{ state: "verified", verification: makeVerification({ evidence: [] }) }} />);
    expect(html).not.toContain("Verified");
    expect(html).toContain('data-state="not_verified"');
  });

  it("says Verified with full evidence and shows the count", () => {
    const html = renderToStaticMarkup(<VerificationBadge patch={{ state: "verified", verification: makeVerification() }} />);
    expect(html).toContain("Verified (4 evidence items)");
  });

  it("fix_applied is shown as not verified", () => {
    const html = renderToStaticMarkup(
      <VerificationBadge patch={{ state: "applied", verification: makeVerification({ outcome: "fix_applied", testsStatus: "not_run" }) }} />,
    );
    expect(html).toContain("Fix applied, not verified");
    expect(html).not.toContain("Verified (");
  });

  it("an unverified AI patch says AI-generated, not yet verified; a template patch does not claim AI", () => {
    expect(renderToStaticMarkup(<VerificationBadge patch={{ state: "proposed", verification: null }} />)).toContain("AI-generated, not yet verified");
    const t = renderToStaticMarkup(<VerificationBadge patch={{ state: "proposed", verification: null, origin: "template" }} />);
    expect(t).toContain("Not yet verified");
    expect(t).not.toContain("AI-generated");
  });
});

describe("verification panel", () => {
  it("lists evidence items and says Verified only when everything holds", () => {
    const html = renderToStaticMarkup(<VerificationPanel patch={makePatch({ state: "verified", verification: makeVerification() })} />);
    expect(html).toContain("sandbox-fake-1");
    expect(html).toContain("Verified: ");
  });

  it("explains when verified has no evidence and never headlines Verified", () => {
    const html = renderToStaticMarkup(<VerificationPanel patch={makePatch({ state: "verified", verification: makeVerification({ evidence: [] }) })} />);
    expect(html).not.toContain("Verified: ");
    expect(html).toContain("No evidence");
  });

  it("not-run tests say there is no test evidence, not passed", () => {
    const html = renderToStaticMarkup(
      <VerificationPanel patch={makePatch({ state: "applied", verification: makeVerification({ outcome: "fix_applied", testsStatus: "not_run" }) })} />,
    );
    expect(html).toContain("No test evidence");
    expect(html).not.toContain("Verified: ");
  });

  it("no verification record says no verification yet", () => {
    expect(renderToStaticMarkup(<VerificationPanel patch={makePatch({ state: "applied" })} />)).toContain("No verification yet");
  });
});

describe("approval form", () => {
  it("approve is disabled without a reason", () => {
    expect(submitTag(renderToStaticMarkup(<ApprovalForm {...formProps} patch={makePatch()} reviewed />))).toContain('disabled=""');
  });

  it("approve is enabled with a reason and the review tick", () => {
    const tag = submitTag(renderToStaticMarkup(<ApprovalForm {...formProps} patch={makePatch()} reason="Reviewed diff and checks, fine" reviewed />));
    expect(tag).not.toContain('disabled=""');
  });

  it("stays disabled when the automatic checks did not pass", () => {
    const patch = makePatch({ validationStatus: "failed" });
    const tag = submitTag(renderToStaticMarkup(<ApprovalForm {...formProps} patch={patch} reason="Reviewed diff and checks, fine" reviewed />));
    expect(tag).toContain('disabled=""');
  });

  it("new dependencies need their own tick", () => {
    const patch = makePatch({ newDependencies: [{ ecosystem: "npm", name: "left-pad", version: "1.0.0", change: "added" }] });
    const props = { ...formProps, patch, reason: "Reviewed diff and checks, fine", reviewed: true };
    expect(submitTag(renderToStaticMarkup(<ApprovalForm {...props} />))).toContain('disabled=""');
    expect(submitTag(renderToStaticMarkup(<ApprovalForm {...props} dependencyAck />))).not.toContain('disabled=""');
  });

  it("sensitive files need their own tick", () => {
    const patch = makePatch({ validation: { status: "passed", checks: [], requiresDependencyAck: false, requiresExtraPathAck: true } });
    const props = { ...formProps, patch, reason: "Reviewed diff and checks, fine", reviewed: true };
    expect(submitTag(renderToStaticMarkup(<ApprovalForm {...props} />))).toContain('disabled=""');
    expect(submitTag(renderToStaticMarkup(<ApprovalForm {...props} extraPathAck />))).not.toContain('disabled=""');
  });

  it("shows the files, the diff fingerprint and says the default branch is never changed (pull request)", () => {
    const html = renderToStaticMarkup(<ApprovalForm {...formProps} patch={makePatch({ delivery: "pull_request" })} />);
    expect(html).toContain("src/db.ts");
    expect(html).toContain(FAKE_SHA.slice(0, 12));
    expect(html).toContain("never changes your default branch");
  });

  it("file delivery says nothing is pushed", () => {
    expect(renderToStaticMarkup(<ApprovalForm {...formProps} patch={makePatch()} />)).toContain("Nothing is pushed anywhere");
  });
});

describe("diff viewer renders text only", () => {
  it("escapes html in diff content and paths", () => {
    const file = { path: "<script>x</script>.ts", additions: 1, deletions: 0, diff: "@@ -1 +1 @@\n+<img src=x onerror=alert(1)>\n" };
    const html = renderToStaticMarkup(<DiffViewer file={file} />);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img");
  });

  it("hides secret-shaped content", () => {
    const file = { path: "a.ts", additions: 1, deletions: 0, diff: "@@ -1 +1 @@\n+const k = 'AKIAFAKEFAKEFAKE1234'\n" };
    expect(renderToStaticMarkup(<DiffViewer file={file} />)).not.toContain("AKIAFAKEFAKEFAKE1234");
  });
});

describe("gate banners", () => {
  it("explain every closed gate in text", () => {
    const html = renderToStaticMarkup(
      <GateBanners
        status={makeStatus({ aiPatchesEnabled: false, remediationWriteEnabled: false, modeBEnabled: false })}
        sandbox={makeGate({ flagEnabled: false, allowed: false, reason: "Mode B is switched off for this platform." })}
      />,
    );
    expect(html).toContain("AI-written fixes are switched off");
    expect(html).toContain("Opening pull requests is switched off");
    expect(html).toContain("Running your code to verify fixes is switched off");
    expect(html).toContain("Mode B is switched off for this platform.");
  });

  it("renders nothing when all gates are open", () => {
    expect(renderToStaticMarkup(<GateBanners status={makeStatus()} sandbox={makeGate()} />)).toBe("");
  });

  it("does not claim anything is on when status is unknown", () => {
    expect(renderToStaticMarkup(<GateBanners status={undefined} sandbox={undefined} />)).toContain("could not be loaded");
  });
});

describe("pipeline board, history and pull request", () => {
  it("places patches by API state", () => {
    const html = renderToStaticMarkup(
      <PipelineBoard patches={[makePatch({ id: "p1", state: "proposed" }), makePatch({ id: "p2", state: "rolled_back" })]} />,
    );
    expect(html).toContain("Proposed (1)");
    expect(html).toContain("Closed (1)");
  });

  it("history shows typed reasons as text and the system actor", () => {
    const html = renderToStaticMarkup(
      <PatchHistory
        events={[
          { id: "e1", patchId: "p", eventType: "rollback_reason", fromState: "applied", toState: "rolled_back", actorUserId: "00000000-0000-0000-0000-000000000000", detail: { reason: "<b>bad</b>" }, createdAt: "2026-01-01T00:00:00Z" },
        ]}
      />,
    );
    expect(html).toContain("System");
    expect(html).toContain("&lt;b&gt;bad&lt;/b&gt;");
  });

  it("links only a github.com pull request and never calls merged fixed", () => {
    const good = renderToStaticMarkup(<PullRequestPanel pr={makePr()} />);
    expect(good).toContain('href="https://github.com/fake-org/fake-repo/pull/7"');
    const bad = renderToStaticMarkup(<PullRequestPanel pr={makePr({ prUrl: "https://evil.example/x", status: "merged", statusLabel: "Merged by your team. Not verified until the next re-scan." })} />);
    expect(bad).not.toContain("href=");
    expect(bad).toContain("does not make the finding resolved");
  });
});
