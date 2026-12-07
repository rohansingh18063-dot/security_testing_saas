// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  approvalRequirements,
  approvalState,
  approveBlockers,
  bundleBlockers,
  canRollback,
  errorText,
  gateNotices,
  isGithubPrUrl,
  isReasonValid,
  markAppliedBlockers,
  pullRequestBlockers,
  rejectBlockers,
  stageOf,
  unverifiedReason,
  verificationDisplay,
  verifyBlockers,
} from "./guards";
import { MEMBER, OWNER, makeGate, makePatch, makeStatus, makeVerification } from "./test-fixtures";

describe("verificationDisplay: verified never without evidence", () => {
  const verifiedPatch = (v = makeVerification()) => ({ state: "verified" as const, verification: v });

  it("is verified only with state verified, outcome verified, all four evidence kinds, clean re-scan and passing tests", () => {
    expect(verificationDisplay(verifiedPatch()).kind).toBe("verified");
  });

  it("downgrades 'verified' with an empty evidence list", () => {
    expect(verificationDisplay(verifiedPatch(makeVerification({ evidence: [] }))).kind).toBe("not_verified");
  });

  it("downgrades when one evidence kind is missing", () => {
    const v = makeVerification();
    const d = verificationDisplay(verifiedPatch({ ...v, evidence: v.evidence.filter((e) => e.kind !== "tests") }));
    expect(d.kind).toBe("not_verified");
  });

  it("downgrades when the re-scan or tests evidence has no run reference", () => {
    const v = makeVerification();
    const noRef = { ...v, evidence: v.evidence.map((e) => (e.kind === "rescan" ? { ...e, ref: null } : e)) };
    expect(unverifiedReason(noRef)).toContain("run reference");
  });

  it.each([
    ["finding still present", { findingPresent: true }],
    ["finding presence unknown", { findingPresent: null }],
    ["new findings unknown", { newFindingsCount: null }],
    ["new findings found", { newFindingsCount: 2 }],
    ["tests not run", { testsStatus: "not_run" as const }],
    ["no re-scan run", { rescanRunId: null }],
  ])("downgrades when %s", (_n, over) => {
    expect(verificationDisplay(verifiedPatch(makeVerification(over))).kind).toBe("not_verified");
  });

  it("outcome verified on a patch that is not in state verified is not shown as verified", () => {
    expect(verificationDisplay({ state: "applied", verification: makeVerification() }).kind).toBe("not_verified");
  });

  it("fix_applied is its own state and never verified", () => {
    const d = verificationDisplay({ state: "applied", verification: makeVerification({ outcome: "fix_applied", testsStatus: "not_run" }) });
    expect(d.kind).toBe("fix_applied");
  });

  it.each(["finding_remains", "regressed", "new_findings", "error"] as const)("maps outcome %s to its own kind", (outcome) => {
    expect(verificationDisplay({ state: "failed", verification: makeVerification({ outcome }) }).kind).toBe(outcome);
  });

  it("no verification record is unverified, failed or rolled back by state", () => {
    expect(verificationDisplay({ state: "proposed", verification: null }).kind).toBe("unverified");
    expect(verificationDisplay({ state: "verified", verification: null }).kind).toBe("unverified");
    expect(verificationDisplay({ state: "failed", verification: null }).kind).toBe("failed");
    expect(verificationDisplay({ state: "rolled_back", verification: makeVerification() }).kind).toBe("rolled_back");
  });
});

describe("approval needs a typed reason and the acknowledgements the patch requires", () => {
  const base = {
    reason: "",
    reviewed: true,
    dependencyAckRequired: false,
    dependencyAck: false,
    extraPathAckRequired: false,
    extraPathAck: false,
    pending: false,
    validationFailed: false,
    diffMissing: false,
  };
  const good = { ...base, reason: "Reviewed the diff, safe change" };

  it("cannot submit without a reason", () => expect(approvalState(base).canSubmit).toBe(false));
  it("whitespace and control characters do not count", () => {
    expect(isReasonValid("          ")).toBe(false);
    expect(isReasonValid("\n\n\n\n\n\n\n\n\n\n\n")).toBe(false);
    expect(isReasonValid("short")).toBe(false);
  });
  it("can submit with a real reason and a review tick", () => expect(approvalState(good).canSubmit).toBe(true));
  it("needs the review tick", () => expect(approvalState({ ...good, reviewed: false }).canSubmit).toBe(false));
  it("needs the dependency tick when the patch adds dependencies", () => {
    const i = { ...good, dependencyAckRequired: true };
    expect(approvalState(i).canSubmit).toBe(false);
    expect(approvalState({ ...i, dependencyAck: true }).canSubmit).toBe(true);
  });
  it("needs the sensitive-path tick when the validation report requires it", () => {
    const i = { ...good, extraPathAckRequired: true };
    expect(approvalState(i).canSubmit).toBe(false);
    expect(approvalState({ ...i, extraPathAck: true }).canSubmit).toBe(true);
  });
  it("is blocked when validation failed, diff missing or a request is pending", () => {
    expect(approvalState({ ...good, validationFailed: true }).canSubmit).toBe(false);
    expect(approvalState({ ...good, diffMissing: true }).canSubmit).toBe(false);
    expect(approvalState({ ...good, pending: true }).canSubmit).toBe(false);
  });
  it("reads requirements from the real DTO fields", () => {
    const p = makePatch({
      newDependencies: [{ ecosystem: "npm", name: "x", version: "1.0.0", change: "added" }],
      validation: { status: "passed", checks: [], requiresDependencyAck: true, requiresExtraPathAck: true },
    });
    expect(approvalRequirements(p)).toMatchObject({ dependencyAckRequired: true, extraPathAckRequired: true, validationFailed: false });
    expect(approvalRequirements(makePatch({ validationStatus: "failed", diff: "" }))).toMatchObject({ validationFailed: true, diffMissing: true });
  });
});

describe("gate banners", () => {
  it("unknown status and sandbox claim nothing is enabled", () => {
    expect(gateNotices(undefined, undefined).map((n) => n.id)).toEqual(["unknown", "mode_b_unknown"]);
  });

  it("default-off server switches produce the three server banners", () => {
    const ids = gateNotices(
      makeStatus({ aiPatchesEnabled: false, remediationWriteEnabled: false, modeBEnabled: false }),
      makeGate({ flagEnabled: false, allowed: false, reason: "Mode B is switched off for this platform." }),
    ).map((n) => n.id);
    expect(ids).toEqual(["ai_off", "write_flag_off", "mode_b_off"]);
  });

  it("shows only the first closed Mode B layer, in server order", () => {
    const closed = { allowed: false, reason: "x" };
    expect(gateNotices(makeStatus(), makeGate({ ...closed, g4ReportRecorded: false })).map((n) => n.id)).toEqual(["g4_not_recorded"]);
    expect(gateNotices(makeStatus(), makeGate({ ...closed, orgOptedIn: false })).map((n) => n.id)).toEqual(["mode_b_opt_out"]);
    expect(gateNotices(makeStatus(), makeGate({ ...closed, orgAcknowledgedCurrentG4: false })).map((n) => n.id)).toEqual(["g4_missing"]);
  });

  it("everything open gives no banners", () => expect(gateNotices(makeStatus(), makeGate())).toEqual([]));
});

describe("action blockers use the API states", () => {
  it("approve: proposed + passed validation + owner/admin", () => {
    expect(approveBlockers(makePatch(), OWNER)).toEqual([]);
    expect(approveBlockers(makePatch(), { userId: "u", role: "admin" })).toEqual([]);
    expect(approveBlockers(makePatch(), MEMBER).length).toBe(1);
    expect(approveBlockers(makePatch(), undefined).length).toBeGreaterThan(0);
    expect(approveBlockers(makePatch({ state: "approved" }), OWNER).length).toBe(1);
    expect(approveBlockers(makePatch({ validationStatus: "failed", diff: "" }), OWNER).length).toBe(2);
  });

  it("reject: proposed only", () => {
    expect(rejectBlockers(makePatch(), OWNER)).toEqual([]);
    expect(rejectBlockers(makePatch({ state: "applied" }), OWNER).length).toBe(1);
  });

  it("'I applied it' is for approved patches with file delivery", () => {
    expect(markAppliedBlockers(makePatch({ state: "approved" }), OWNER)).toEqual([]);
    expect(markAppliedBlockers(makePatch({ state: "approved", delivery: "pull_request" }), OWNER).length).toBe(1);
    expect(markAppliedBlockers(makePatch({ state: "proposed" }), OWNER).length).toBe(1);
  });

  it("pull request: approved, pull_request delivery, write flag, owner or approver, CI tick", () => {
    const ok = makePatch({ state: "approved", delivery: "pull_request" });
    expect(pullRequestBlockers(ok, makeStatus(), OWNER, false)).toEqual([]);
    expect(pullRequestBlockers(makePatch({ state: "approved" }), makeStatus(), OWNER, false).length).toBe(1);
    expect(pullRequestBlockers(ok, makeStatus({ remediationWriteEnabled: false }), OWNER, false).length).toBe(1);
    expect(pullRequestBlockers(ok, undefined, OWNER, false).length).toBe(1);
    expect(pullRequestBlockers(ok, makeStatus(), MEMBER, false).length).toBe(1);
    const withApproval = makePatch({
      state: "approved",
      delivery: "pull_request",
      approval: {
        id: "a",
        patchId: "p",
        decision: "approved",
        approvedBy: MEMBER.userId,
        approverRole: "admin",
        reason: "reasonable reason",
        dependencyAck: false,
        extraPathAck: false,
        diffSha256: "a".repeat(64),
        createdAt: "2026-01-01T00:00:00Z",
      },
    });
    expect(pullRequestBlockers(withApproval, makeStatus(), MEMBER, false)).toEqual([]);
    const ci = makePatch({ state: "approved", delivery: "pull_request", validation: { status: "passed", checks: [], requiresDependencyAck: false, requiresExtraPathAck: true } });
    expect(pullRequestBlockers(ci, makeStatus(), OWNER, false).length).toBe(1);
    expect(pullRequestBlockers(ci, makeStatus(), OWNER, true)).toEqual([]);
  });

  it("verify needs an applied patch and an open sandbox gate (/sandbox/gate allowed)", () => {
    const applied = makePatch({ state: "applied" });
    expect(verifyBlockers(applied, OWNER, makeGate())).toEqual([]);
    expect(verifyBlockers(makePatch({ state: "approved" }), OWNER, makeGate()).length).toBe(1);
    expect(verifyBlockers(applied, OWNER, undefined).length).toBe(1);
    expect(verifyBlockers(applied, MEMBER, makeGate()).length).toBe(1);
    const closed = verifyBlockers(applied, OWNER, makeGate({ allowed: false, reason: "An owner has not acknowledged the report." }));
    expect(closed).toEqual(["An owner has not acknowledged the report."]);
  });

  it("bundle download: file delivery and approved, applied or verified", () => {
    expect(bundleBlockers({ state: "approved", delivery: "zip_bundle" })).toEqual([]);
    expect(bundleBlockers({ state: "proposed", delivery: "zip_bundle" }).length).toBe(1);
    expect(bundleBlockers({ state: "approved", delivery: "pull_request" }).length).toBe(1);
  });

  it("rollback follows PATCH_TRANSITIONS; failed only when it was applied", () => {
    expect(canRollback({ state: "proposed", appliedAt: null })).toBe(false);
    expect(canRollback({ state: "rolled_back", appliedAt: null })).toBe(false);
    expect(canRollback({ state: "approved", appliedAt: null })).toBe(true);
    expect(canRollback({ state: "verified", appliedAt: "x" })).toBe(true);
    expect(canRollback({ state: "failed", appliedAt: null })).toBe(false);
    expect(canRollback({ state: "failed", appliedAt: "x" })).toBe(true);
  });
});

describe("pipeline, links and errors", () => {
  it("maps states to stages", () => {
    expect(stageOf(makePatch({ state: "proposed" }))).toBe("proposed");
    expect(stageOf(makePatch({ state: "applied" }))).toBe("applied");
    expect(stageOf(makePatch({ state: "verified" }))).toBe("checked");
    expect(stageOf(makePatch({ state: "failed", verification: makeVerification({ outcome: "regressed" }) }))).toBe("checked");
    expect(stageOf(makePatch({ state: "failed" }))).toBe("closed");
    expect(stageOf(makePatch({ state: "rolled_back" }))).toBe("closed");
  });

  it("links only github.com pull request addresses", () => {
    expect(isGithubPrUrl("https://github.com/o/r/pull/7")).toBe(true);
    expect(isGithubPrUrl("https://evil.example/o/r/pull/7")).toBe(false);
    expect(isGithubPrUrl("javascript:alert(1)")).toBe(false);
    expect(isGithubPrUrl(null)).toBe(false);
  });

  it("maps refusal codes to fixed sentences and falls back to the server message", () => {
    expect(errorText({ code: "ci_paths_need_confirmation", message: "x" })).toContain("CI");
    expect(errorText({ code: "unknown_thing", message: "Server said no." })).toBe("Server said no.");
    expect(errorText(null)).toContain("Something went wrong");
  });
});
