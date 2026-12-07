// Pure rules for the AI Fix Center UI. No React, no network: safe to unit test.
//
// This is the single place that decides (a) whether a patch may be labelled "verified", (b) whether each action
// button is enabled, and (c) which gate banners to show. The server enforces every gate itself (and the database
// re-checks the important ones); the UI never relies on being the only guard, it only refuses to over-claim.
//
// Vocabulary below is the API's own: patch states proposed|approved|applied|verified|failed|rolled_back, verification
// outcomes verified|fix_applied|finding_remains|regressed|new_findings|error. Nothing is translated or invented.

import type {
  GithubWriteStatusDto,
  PatchDto,
  PatchState,
  PrStatus,
  RemediationStatusDto,
  SandboxGateStatusDto,
  ValidationFinding,
  VerificationDto,
  Viewer,
  WriteOptInState,
} from "./types";

// ---------- who may act (advisory; the API returns 403 and the database re-checks) ----------

/** Mirrors APPROVER_ROLES in @audit/shared (owner, admin). Kept local so this file loads without the package. */
export function isApproverRole(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

const NEED_ROLE = "Only an owner or admin can do this.";

// ---------- verification label ----------

/**
 * Evidence kinds that must all be present before the word "verified" may be shown. They are the same four kinds the
 * API attaches to a verified result; held here as plain strings so the UI does not depend on the package's constant
 * names.
 */
export const REQUIRED_EVIDENCE_KINDS = ["rescan", "finding_absent", "no_new_findings", "tests"] as const;

export type VerificationDisplay =
  | { kind: "verified"; evidenceCount: number }
  | { kind: "fix_applied" }
  | { kind: "finding_remains" }
  | { kind: "regressed" }
  | { kind: "new_findings" }
  | { kind: "error" }
  | { kind: "not_verified"; why: string }
  | { kind: "rolled_back" }
  | { kind: "failed" }
  | { kind: "unverified" };

/**
 * "Verified" is shown only when ALL hold: the patch state is `verified`, the latest verification outcome is
 * `verified`, the re-scan found the finding gone and no new findings, tests passed, and the four evidence kinds are
 * attached (re-scan and tests with a run reference). Anything else is downgraded and says why. A stored `verified`
 * without evidence is never shown as verified.
 */
export function verificationDisplay(patch: Pick<PatchDto, "state" | "verification">): VerificationDisplay {
  if (patch.state === "rolled_back") return { kind: "rolled_back" };
  const v = patch.verification;
  if (!v) return patch.state === "failed" ? { kind: "failed" } : { kind: "unverified" };
  switch (v.outcome) {
    case "verified": {
      const why = unverifiedReason(v) ?? (patch.state === "verified" ? null : "The patch record is not in the verified state.");
      return why === null ? { kind: "verified", evidenceCount: v.evidence.length } : { kind: "not_verified", why };
    }
    case "fix_applied":
      return { kind: "fix_applied" };
    case "finding_remains":
      return { kind: "finding_remains" };
    case "regressed":
      return { kind: "regressed" };
    case "new_findings":
      return { kind: "new_findings" };
    case "error":
      return { kind: "error" };
    default:
      return { kind: "not_verified", why: "The verification result is not one this page knows." };
  }
}

/** null means every condition for "verified" holds. Otherwise the first missing condition, in plain words. */
export function unverifiedReason(v: VerificationDto): string | null {
  if (v.evidence.length === 0) return "No evidence was attached to this result.";
  for (const kind of REQUIRED_EVIDENCE_KINDS) {
    const e = v.evidence.find((x) => x.kind === kind);
    if (!e) return `Evidence is missing: ${kind}.`;
    if ((kind === "rescan" || kind === "tests") && !e.ref) return `The ${kind} evidence has no run reference.`;
  }
  if (v.rescanRunId === null) return "There is no re-scan run behind this result.";
  if (v.findingPresent !== false) {
    return v.findingPresent === true ? "The original problem is still detected." : "It could not be confirmed that the original problem is gone.";
  }
  if (v.newFindingsCount === null) return "It could not be determined whether new problems were introduced.";
  if (v.newFindingsCount > 0) return "New problems were found after the change.";
  if (v.testsStatus !== "passed") return "Tests did not pass or were not run.";
  return null;
}

/** Plain-language headline for a verification display. */
export function verificationHeadline(d: VerificationDisplay): string {
  switch (d.kind) {
    case "verified":
      return "Verified: a re-scan and passing tests confirm the original problem is gone and no new problem appeared";
    case "fix_applied":
      return "Fix applied, not verified: the original problem was not found again, but tests did not run or were not available";
    case "finding_remains":
      return "Not fixed: the original problem is still detected after the change";
    case "regressed":
      return "Regressed: tests that passed before the change now fail";
    case "new_findings":
      return "Not accepted: the change introduced new problems";
    case "error":
      return "Verification could not complete. Nothing is claimed either way";
    case "not_verified":
      return `Not verified. ${d.why}`;
    case "rolled_back":
      return "Rolled back";
    case "failed":
      return "Closed without being applied (rejected or failed)";
    default:
      return "Not verified yet";
  }
}

// ---------- reasons (approve, reject, roll back) ----------

/** Same limits as PATCH_LIMITS.minReasonChars / maxReasonChars in @audit/shared (the schema is strict about them). */
export const MIN_REASON_LENGTH = 10;
export const MAX_REASON_LENGTH = 2000;

/** Trimmed text with control characters turned into spaces, so whitespace cannot satisfy the rule. */
export function normalizedReason(reason: string): string {
  // eslint-disable-next-line no-control-regex
  return reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
}

export function isReasonValid(reason: string): boolean {
  return normalizedReason(reason).length >= MIN_REASON_LENGTH && reason.trim().length <= MAX_REASON_LENGTH;
}

// ---------- approval ----------

/** What the approver must additionally confirm, taken from the patch the API sent. */
export function approvalRequirements(patch: Pick<PatchDto, "newDependencies" | "validation" | "validationStatus" | "diff">) {
  return {
    dependencyAckRequired: patch.newDependencies.length > 0,
    extraPathAckRequired: patch.validation?.requiresExtraPathAck === true,
    validationFailed: patch.validationStatus !== "passed",
    diffMissing: patch.diff.length === 0,
  };
}

export interface ApprovalInput {
  reason: string;
  /** "I reviewed the diff" tick. */
  reviewed: boolean;
  dependencyAckRequired: boolean;
  dependencyAck: boolean;
  extraPathAckRequired: boolean;
  extraPathAck: boolean;
  /** An approval request is already in flight. */
  pending: boolean;
  /** Validation did not pass: approval is not offered. */
  validationFailed: boolean;
  /** No diff text to bind the approval to. */
  diffMissing: boolean;
}

export interface ApprovalState {
  canSubmit: boolean;
  /** Plain-language list of what is still missing; empty when canSubmit. */
  missing: string[];
}

export function approvalState(i: ApprovalInput): ApprovalState {
  const missing: string[] = [];
  if (i.validationFailed) missing.push("The automatic checks did not pass, so this patch cannot be approved.");
  if (i.diffMissing) missing.push("There is no diff to approve.");
  if (!isReasonValid(i.reason)) missing.push(`Type a reason of at least ${MIN_REASON_LENGTH} characters.`);
  if (!i.reviewed) missing.push("Confirm that you reviewed the diff.");
  if (i.dependencyAckRequired && !i.dependencyAck) missing.push("Confirm the new dependencies this patch adds.");
  if (i.extraPathAckRequired && !i.extraPathAck) missing.push("Confirm the sensitive files (build, CI or key files) this patch changes.");
  if (i.pending) missing.push("Waiting for the server.");
  return { canSubmit: missing.length === 0, missing };
}

// ---------- gates (banners) ----------

export interface GateNotice {
  id:
    | "unknown"
    | "ai_off"
    | "write_flag_off"
    | "mode_b_unknown"
    | "mode_b_off"
    | "g4_not_recorded"
    | "mode_b_opt_out"
    | "g4_missing";
  title: string;
  body: string;
}

/**
 * Banners for every gate that is currently closed. An unknown status (not loaded) claims nothing is enabled.
 * At most one Mode B banner is shown: the first closed layer, in the same order the server checks them
 * (platform flag, G4 report recorded, organisation opt-in, organisation acknowledgement).
 */
export function gateNotices(status: RemediationStatusDto | undefined, sandbox: SandboxGateStatusDto | undefined): GateNotice[] {
  const out: GateNotice[] = [];
  if (!status) {
    out.push({
      id: "unknown",
      title: "Fix status could not be loaded",
      body: "Until it loads, anything that depends on the server switches (pull requests) is switched off. Reload the page to try again.",
    });
  } else {
    if (!status.aiPatchesEnabled) {
      out.push({
        id: "ai_off",
        title: "AI-written fixes are switched off on this server",
        body: "No new AI fixes are written. Ready-made fix templates still work and existing fixes stay visible. The server operator controls this switch (FEATURE_AI_ENABLED); it is off by default.",
      });
    }
    if (!status.remediationWriteEnabled) {
      out.push({
        id: "write_flag_off",
        title: "Opening pull requests is switched off on this server",
        body: "Fixes cannot be sent to GitHub. Choose file delivery: download the approved patch and apply it yourself. The server operator controls this switch (FEATURE_REMEDIATION_WRITE_ENABLED); it is off by default.",
      });
    }
  }
  if (!sandbox) {
    out.push({
      id: "mode_b_unknown",
      title: "Sandbox status could not be loaded",
      body: "Until it loads, verification stays off. Fixes remain not verified, which is not the same as failed.",
    });
  } else if (!sandbox.allowed) {
    const base = "Verification needs to run your project's own tests in an isolated sandbox (Mode B). Until then fixes stay not verified, which is not the same as failed.";
    if (!sandbox.flagEnabled) {
      out.push({ id: "mode_b_off", title: "Running your code to verify fixes is switched off on this server", body: `${base} It stays off until an independent sandbox escape test (gate G4) has passed.` });
    } else if (!sandbox.g4ReportRecorded) {
      out.push({ id: "g4_not_recorded", title: "The sandbox safety test (gate G4) has not been recorded", body: `${base} Nothing runs your code until that report is recorded.` });
    } else if (!sandbox.orgOptedIn) {
      out.push({ id: "mode_b_opt_out", title: "Your organisation has not allowed running its code", body: `${base} An owner can allow it in Fix settings.` });
    } else if (!sandbox.orgAcknowledgedCurrentG4) {
      out.push({ id: "g4_missing", title: "The current sandbox safety report has not been acknowledged", body: `${base} An owner must acknowledge the current report in Fix settings.` });
    } else {
      out.push({ id: "mode_b_off", title: "Verification in the sandbox is not available", body: base });
    }
  }
  return out;
}

// ---------- action blockers (empty list = the button may be enabled) ----------

const isCiAckNeeded = (p: Pick<PatchDto, "validation">): boolean => p.validation?.requiresExtraPathAck === true;
export { isCiAckNeeded };

/** Approve needs a proposed patch that passed validation, and an owner or admin. */
export function approveBlockers(patch: PatchDto, viewer: Viewer | undefined): string[] {
  const b: string[] = [];
  if (!viewer) b.push("Your role could not be loaded.");
  else if (!isApproverRole(viewer.role)) b.push(NEED_ROLE);
  if (patch.state !== "proposed") b.push("Only a proposed patch can be approved.");
  const r = approvalRequirements(patch);
  if (r.validationFailed) b.push("The automatic checks did not pass.");
  if (r.diffMissing) b.push("There is no diff to approve.");
  return b;
}

export function rejectBlockers(patch: PatchDto, viewer: Viewer | undefined): string[] {
  const b: string[] = [];
  if (!viewer) b.push("Your role could not be loaded.");
  else if (!isApproverRole(viewer.role)) b.push(NEED_ROLE);
  if (patch.state !== "proposed") b.push("Only a proposed patch can be rejected.");
  return b;
}

/** "I applied this patch": file delivery only, after approval. */
export function markAppliedBlockers(patch: PatchDto, viewer: Viewer | undefined): string[] {
  const b: string[] = [];
  if (!viewer) b.push("Your role could not be loaded.");
  else if (!isApproverRole(viewer.role)) b.push(NEED_ROLE);
  if (patch.state !== "approved") b.push("A person must approve the patch first.");
  if (patch.delivery !== "zip_bundle") b.push("This patch is delivered as a pull request, so it is marked applied when the pull request opens.");
  return b;
}

/**
 * Open a pull request (4c). The server also needs the organisation's GitHub write opt-in, GitHub's live permission
 * report and the project's repository; those are refused with a code and shown after the click.
 */
export function pullRequestBlockers(patch: PatchDto, status: RemediationStatusDto | undefined, viewer: Viewer | undefined, ciConfirmed: boolean): string[] {
  const b: string[] = [];
  if (patch.state !== "approved") b.push("A person must approve the patch first.");
  if (patch.delivery !== "pull_request") b.push("This patch uses file delivery. Download it and apply it yourself.");
  if (!status) b.push("Fix status could not be loaded.");
  else if (!status.remediationWriteEnabled) b.push("Opening pull requests is switched off on this server.");
  if (!viewer) b.push("Your role could not be loaded.");
  else if (viewer.role !== "owner" && patch.approval?.approvedBy !== viewer.userId) b.push("Only an owner or the person who approved the patch can send it to GitHub.");
  if (isCiAckNeeded(patch) && !ciConfirmed) b.push("Confirm that you reviewed the changes to build, CI or key files.");
  return b;
}

/**
 * Verify needs an applied patch, an owner or admin and an OPEN sandbox gate (GET /sandbox/gate `allowed`). The API
 * itself would also accept a re-scan-only run; this page deliberately stays conservative and offers verification only
 * when the whole gate is open.
 */
export function verifyBlockers(patch: PatchDto, viewer: Viewer | undefined, sandbox: SandboxGateStatusDto | undefined): string[] {
  const b: string[] = [];
  if (!viewer) b.push("Your role could not be loaded.");
  else if (!isApproverRole(viewer.role)) b.push(NEED_ROLE);
  if (patch.state !== "applied") b.push("Only an applied patch can be verified. Mark it applied (or open its pull request) first.");
  if (!sandbox) b.push("Sandbox status could not be loaded.");
  else if (!sandbox.allowed) b.push(sandbox.reason.length > 0 ? sandbox.reason : "The sandbox gate is closed.");
  return b;
}

/** States the API lets a patch leave through `rolled_back` (PATCH_TRANSITIONS). `failed` only if it was applied. */
export function canRollback(patch: Pick<PatchDto, "state" | "appliedAt">): boolean {
  switch (patch.state) {
    case "approved":
    case "applied":
    case "verified":
      return true;
    case "failed":
      return patch.appliedAt !== null;
    default:
      return false;
  }
}

export function rollbackBlockers(patch: PatchDto, viewer: Viewer | undefined): string[] {
  const b: string[] = [];
  if (!viewer) b.push("Your role could not be loaded.");
  else if (!isApproverRole(viewer.role)) b.push(NEED_ROLE);
  if (!canRollback(patch)) b.push("This patch cannot be rolled back from its current state.");
  return b;
}

/** Download of the approved ZIP bundle: API allows approved, applied and verified patches with file delivery only. */
export function bundleBlockers(patch: Pick<PatchDto, "state" | "delivery">): string[] {
  const b: string[] = [];
  if (patch.delivery !== "zip_bundle") b.push("The download is only for patches with file delivery.");
  if (!["approved", "applied", "verified"].includes(patch.state)) b.push("The download is available after a person approves the patch.");
  return b;
}

// ---------- labels ----------

export const STATE_LABEL: Record<PatchState, string> = {
  proposed: "Proposed, waiting for a person to review",
  approved: "Approved, not applied yet",
  applied: "Applied, waiting for verification",
  verified: "Verification finished",
  failed: "Closed: rejected or failed",
  rolled_back: "Rolled back",
};

export const CHECK_LABEL: Record<string, string> = {
  diff_format: "The patch is a well-formed unified diff",
  size_caps: "The patch is within the size limits",
  path_scope: "Only files related to the finding are changed",
  path_safety: "No unsafe or sensitive file paths",
  applies_cleanly: "It applies cleanly to the audited code",
  syntax_parse: "Changed files still parse",
  no_secret_introduced: "No secret is added",
  no_lockfile_tamper: "Lockfile changes match their manifest",
  no_new_dependency: "No new dependency is added",
  injection_screen: "No hidden instructions, links or commands",
};

export type CheckOutcome = "passed" | "failed" | "not_assessed";
export function checkOutcome(c: Pick<ValidationFinding, "ok" | "skipped">): CheckOutcome {
  if (c.skipped) return "not_assessed";
  return c.ok ? "passed" : "failed";
}

export const WRITE_STATE_LABEL: Record<WriteOptInState, string> = {
  disabled_by_platform: "Switched off on this server",
  not_opted_in: "Not allowed (default)",
  requested: "Requested: waiting for you to accept the permission request on GitHub",
  active: "Allowed and GitHub grants write access",
  permission_missing: "Allowed here, but GitHub no longer grants write access",
  revoked: "Switched off",
};

// ---------- pull request ----------

export function isGithubPrUrl(url: string | null): url is string {
  return url !== null && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/.test(url);
}

/** Only an https://github.com/<owner>/<repo>/pull/<n> link or the app-install page is ever turned into a link. */
export function isGithubUpgradeUrl(url: string | null): url is string {
  return url !== null && /^https:\/\/github\.com\//.test(url);
}

export const PR_ACTIVE: ReadonlySet<PrStatus> = new Set<PrStatus>(["creating_branch", "branch_created", "pr_open"]);

// ---------- pipeline ----------

export type PipelineStage = "proposed" | "approved" | "applied" | "checked" | "closed";

export const PIPELINE_STAGES: readonly { id: Exclude<PipelineStage, "closed">; label: string }[] = [
  { id: "proposed", label: "Proposed" },
  { id: "approved", label: "Approved" },
  { id: "applied", label: "Applied or pull request opened" },
  { id: "checked", label: "Verification finished" },
];

/** Where a patch sits on the board. `failed` after a verification belongs to "Verification finished", not "Closed". */
export function stageOf(patch: Pick<PatchDto, "state" | "verification">): PipelineStage {
  switch (patch.state) {
    case "proposed":
      return "proposed";
    case "approved":
      return "approved";
    case "applied":
      return "applied";
    case "verified":
      return "checked";
    case "failed":
      return patch.verification ? "checked" : "closed";
    default:
      return "closed"; // rolled_back
  }
}

// ---------- errors ----------

/** Refusal codes the API sends (4a/4b/4c) mapped to plain sentences. Unknown codes fall back to the server message. */
const CODE_TEXT: Record<string, string> = {
  ai_disabled: "AI-written fixes are switched off on this server.",
  remediation_write_disabled: "Opening pull requests is switched off on this server.",
  mode_b_disabled: "Running customer code is switched off on this server.",
  verification_unavailable: "Verification is not available right now.",
  feature_disabled: "This feature is switched off on this server.",
  not_opted_in: "Your organisation has not allowed GitHub changes yet. An owner can allow it in Fix settings.",
  github_permission_missing: "GitHub no longer grants the write permissions the app needs. An owner must accept them on GitHub.",
  patch_not_approved: "The patch must be approved first.",
  patch_not_found: "That patch was not found.",
  patch_stale_base: "The repository changed since the audit. Run a new audit before sending this fix.",
  branch_not_allowed: "That branch name is not allowed. The app only creates its own new branches.",
  path_not_allowed: "The patch touches a file path the app is not allowed to write.",
  patch_too_large: "The patch is too large to send as a pull request.",
  ci_paths_need_confirmation: "The patch changes build, CI or key files. Tick the confirmation to continue.",
  not_a_github_project: "Pull requests need a project that came from GitHub. Use the patch file instead.",
  installation_suspended: "The GitHub App installation is suspended.",
  already_in_progress: "A delivery for this patch is already in progress.",
  branch_already_exists: "The fix branch already exists on GitHub. Check GitHub; the app never overwrites a branch.",
  forbidden_role: "Only an owner or the person who approved the patch can send it to GitHub.",
};

/** Text for an error from the API client (duck-typed: { code, message }). Never includes anything but fixed text or the server message. */
export function errorText(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (typeof e === "object" && e !== null) {
    const { code, message } = e as { code?: unknown; message?: unknown };
    if (typeof code === "string" && CODE_TEXT[code]) return CODE_TEXT[code] as string;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return fallback;
}

/** Event type -> plain label for the history list. Unknown types are shown as their own (text) name. */
export const EVENT_LABEL: Record<string, string> = {
  created: "Patch proposed",
  state_changed: "State changed",
  approved: "Approved by a person",
  rejected: "Rejected by a person",
  rollback_reason: "Rolled back (reason recorded)",
  verification_requested: "Verification requested",
};

export const ZERO_UUID = "00000000-0000-0000-0000-000000000000";

/** Write-status helper for the settings page: is a GitHub write permission request currently open? */
export function writeStatusNeedsConfirm(s: Pick<GithubWriteStatusDto, "state">): boolean {
  return s.state === "requested";
}
