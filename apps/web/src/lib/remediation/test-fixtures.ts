// Test-only builders (typed against the real shared DTOs, obviously fake values). Not imported by app code.
import type { PatchDto, RemediationPrDto, RemediationStatusDto, SandboxGateStatusDto, VerificationDto, Viewer } from "./types";

export const FAKE_SHA = "a".repeat(64);
export const FAKE_UUID = "11111111-1111-4111-8111-111111111111";
export const FAKE_UUID_2 = "22222222-2222-4222-8222-222222222222";

/** A fully evidenced, genuinely verified result. */
export function makeVerification(over: Partial<VerificationDto> = {}): VerificationDto {
  return {
    id: "ver-fake-1",
    patchId: "patch-fake-1",
    outcome: "verified",
    rescanRunId: "run-fake-1",
    findingPresent: false,
    newFindingsCount: 0,
    testsStatus: "passed",
    testsTotal: 3,
    testsFailed: 0,
    modeBUsed: true,
    evidence: [
      { kind: "rescan", ref: "run-fake-1", detail: {} },
      { kind: "finding_absent", ref: "run-fake-1", detail: {} },
      { kind: "no_new_findings", ref: "run-fake-1", detail: {} },
      { kind: "tests", ref: "sandbox-fake-1", detail: {} },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

export const FAKE_DIFF = "--- a/src/db.ts\n+++ b/src/db.ts\n@@ -1,2 +1,2 @@\n ctx\n-old\n+new\n";

export function makePatch(over: Partial<PatchDto> = {}): PatchDto {
  return {
    id: "patch-fake-1",
    projectId: "project-fake-1",
    findingId: "finding-fake-1",
    snapshotId: "snapshot-fake-1",
    origin: "ai",
    aiLabel: "AI-generated",
    templateId: null,
    state: "proposed",
    delivery: "zip_bundle",
    diff: FAKE_DIFF,
    diffSha256: FAKE_SHA,
    filesTouched: ["src/db.ts"],
    additions: 1,
    deletions: 1,
    rationale: "The query concatenates user input.",
    newDependencies: [],
    validationStatus: "passed",
    validation: {
      status: "passed",
      checks: [{ check: "applies_cleanly", ok: true, message: "Applies cleanly." }],
      requiresDependencyAck: false,
      requiresExtraPathAck: false,
    },
    failedReason: null,
    createdBy: FAKE_UUID,
    createdAt: "2026-01-01T00:00:00Z",
    appliedAt: null,
    verifiedAt: null,
    rolledBackAt: null,
    approval: null,
    verification: null,
    ...over,
  };
}

export function makeStatus(over: Partial<RemediationStatusDto> = {}): RemediationStatusDto {
  return { featureEnabled: true, aiPatchesEnabled: true, modeBEnabled: true, remediationWriteEnabled: true, templates: [], ...over };
}

export function makeGate(over: Partial<SandboxGateStatusDto> = {}): SandboxGateStatusDto {
  return {
    flagEnabled: true,
    g4ReportRecorded: true,
    orgOptedIn: true,
    orgAcknowledgedCurrentG4: true,
    allowed: true,
    reason: "",
    notice: "Mode B is not approved until gate G4 passes.",
    ...over,
  };
}

export const OWNER: Viewer = { userId: FAKE_UUID, role: "owner" };
export const MEMBER: Viewer = { userId: FAKE_UUID_2, role: "member" };

export function makePr(over: Partial<RemediationPrDto> = {}): RemediationPrDto {
  return {
    id: FAKE_UUID,
    patchId: "patch-fake-1",
    projectId: "project-fake-1",
    findingIds: [FAKE_UUID],
    repoFullName: "fake-org/fake-repo",
    baseBranch: "main",
    baseCommitSha: "b".repeat(40),
    headBranch: "audit/fix-0123456789ab",
    headCommitSha: "c".repeat(40),
    prNumber: 7,
    prUrl: "https://github.com/fake-org/fake-repo/pull/7",
    patchOrigin: "ai",
    approvedByUserId: FAKE_UUID,
    approvedAt: "2026-01-01T00:00:00Z",
    status: "pr_open",
    statusLabel: "Pull request open, waiting for your review",
    history: [{ status: "pr_open", at: "2026-01-01T00:00:00Z", reason: null }],
    createdAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}
