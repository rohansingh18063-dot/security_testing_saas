// Remediation contract (Phase 4, key 4b-patches). Docs: 08 section 7, 10 section 5.8.
// Pure types, constants and zod schemas shared by API, worker and web. No I/O.
//
// Principles encoded here:
//  - A patch is a PROPOSAL. Only the deterministic verification engine may call it verified.
//  - AI-origin patches are always labelled 'AI-generated' and need a human approval like every other patch.
//  - 'verified' needs evidence: re-scan run id, finding gone, no new findings, tests passed. Tests absent means
//    'fix_applied' (the patch stays 'applied'); that is never shown as verified.
import { z } from 'zod';

// ----------------------------------------------------------------------------- state machine
export const PATCH_STATES = ['proposed', 'approved', 'applied', 'verified', 'failed', 'rolled_back'] as const;
export type PatchState = (typeof PATCH_STATES)[number];

/**
 * Allowed transitions. MIRRORED by the trigger remediation_patches_guard in 0024 (the database is the last line of
 * defence); keep both in sync. 'failed' keeps one exit (rolled_back) so an applied-then-failed patch can be undone;
 * the trigger only allows that exit when applied_at is set.
 */
export const PATCH_TRANSITIONS: Readonly<Record<PatchState, readonly PatchState[]>> = {
  proposed: ['approved', 'failed'],
  approved: ['applied', 'failed', 'rolled_back'],
  applied: ['verified', 'failed', 'rolled_back'],
  verified: ['rolled_back'],
  failed: ['rolled_back'],
  rolled_back: [],
};

export function canTransition(from: PatchState, to: PatchState): boolean {
  return PATCH_TRANSITIONS[from].includes(to);
}

// ----------------------------------------------------------------------------- origins, limits
export const PATCH_ORIGINS = ['template', 'ai'] as const;
export type PatchOrigin = (typeof PATCH_ORIGINS)[number];

export const PATCH_DELIVERIES = ['zip_bundle', 'pull_request'] as const;
export type PatchDelivery = (typeof PATCH_DELIVERIES)[number];

/** Hard size caps, enforced by the validator, the zod schemas and CHECK constraints in 0024. */
export const PATCH_LIMITS = {
  maxDiffBytes: 200_000,
  maxFiles: 20,
  maxChangedLines: 1_500,
  maxRationaleChars: 4_000,
  /** Cap for AI generation: smaller than the global cap, a big AI diff is hard to review. */
  maxAiDiffBytes: 60_000,
  maxAiFiles: 8,
  minReasonChars: 10,
  maxReasonChars: 2_000,
} as const;

/** Roles that may approve a patch (docs/08 section 7). The DB trigger re-checks against org_members. */
export const APPROVER_ROLES = ['owner', 'admin'] as const;
export type ApproverRole = (typeof APPROVER_ROLES)[number];
export const isApproverRole = (r: string): r is ApproverRole => (APPROVER_ROLES as readonly string[]).includes(r);

// ----------------------------------------------------------------------------- validation
export const VALIDATION_CHECKS = [
  'diff_format', // strict unified diff, no binary, no renames
  'size_caps',
  'path_scope', // only files in the finding's evidence context (AI) / template scope
  'path_safety', // no traversal, no absolute path, no .git, no CI/secret files without extra confirmation
  'applies_cleanly', // hunks match the audited snapshot content
  'syntax_parse', // post-apply parse of each changed file (supported languages only)
  'no_secret_introduced', // added lines scanned with the Module 06 detectors
  'no_lockfile_tamper', // lockfile may change only together with its manifest
  'no_new_dependency', // new dependency => explicit approval item
  'injection_screen', // output must not carry instructions, URLs or commands absent from context
] as const;
export type ValidationCheck = (typeof VALIDATION_CHECKS)[number];

export const VALIDATION_STATUSES = ['pending', 'passed', 'failed'] as const;
export type ValidationStatus = (typeof VALIDATION_STATUSES)[number];

export interface ValidationFinding {
  check: ValidationCheck;
  ok: boolean;
  /** Plain-language reason; never contains file content or a secret value. */
  message: string;
  /** Some checks can only be skipped honestly: 'skipped' is not 'ok'. */
  skipped?: boolean;
}

export interface ValidationReport {
  status: Exclude<ValidationStatus, 'pending'>;
  checks: ValidationFinding[];
  /** Extra confirmations the approver must tick (docs/08: CI config/secrets files, new dependencies). */
  requiresDependencyAck: boolean;
  requiresExtraPathAck: boolean;
}

// ----------------------------------------------------------------------------- dependencies
export const NewDependencySchema = z.object({
  ecosystem: z.enum(['npm', 'pypi', 'maven', 'go', 'cargo', 'nuget', 'rubygems', 'other']),
  name: z.string().min(1).max(214),
  version: z.string().min(1).max(100),
  /** 'added' = a package the project did not have; bumps of an existing package are not new dependencies. */
  change: z.enum(['added']),
});
export type NewDependency = z.infer<typeof NewDependencySchema>;

// ----------------------------------------------------------------------------- DTOs
export interface PatchDto {
  id: string;
  projectId: string;
  findingId: string;
  snapshotId: string;
  origin: PatchOrigin;
  /** Always 'AI-generated' for origin 'ai', null for deterministic templates. */
  aiLabel: 'AI-generated' | null;
  templateId: string | null;
  state: PatchState;
  delivery: PatchDelivery;
  diff: string; // text only; the web renders it as text
  diffSha256: string;
  filesTouched: string[];
  additions: number;
  deletions: number;
  rationale: string;
  newDependencies: NewDependency[];
  validationStatus: ValidationStatus;
  validation: ValidationReport | null;
  failedReason: string | null;
  createdBy: string;
  createdAt: string;
  appliedAt: string | null;
  verifiedAt: string | null;
  rolledBackAt: string | null;
  approval: ApprovalDto | null;
  /** Latest verification, if any. 'fix_applied' is NOT verified. */
  verification: VerificationDto | null;
}

export interface ApprovalDto {
  id: string;
  patchId: string;
  decision: 'approved' | 'rejected';
  approvedBy: string; // named human user id
  approverRole: ApproverRole;
  reason: string;
  dependencyAck: boolean;
  extraPathAck: boolean;
  diffSha256: string;
  createdAt: string;
}

export interface PatchEventDto {
  id: string;
  patchId: string;
  eventType: string;
  fromState: PatchState | null;
  toState: PatchState | null;
  actorUserId: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

// ----------------------------------------------------------------------------- verification
export const VERIFICATION_OUTCOMES = [
  'verified', // finding gone, no new findings, tests passed
  'fix_applied', // finding gone, no new findings, tests absent/not run: NEVER verified
  'finding_remains', // fix does not remove the finding
  'regressed', // tests that passed before now fail
  'new_findings', // fix introduced a new finding
  'error', // verification could not complete: nothing is claimed
] as const;
export type VerificationOutcome = (typeof VERIFICATION_OUTCOMES)[number];

export const TEST_STATUSES = ['passed', 'failed', 'not_run', 'unavailable'] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

export const VERIFICATION_EVIDENCE_KINDS = ['rescan', 'finding_absent', 'no_new_findings', 'tests'] as const;
export type VerificationEvidenceKind = (typeof VERIFICATION_EVIDENCE_KINDS)[number];

export interface VerificationEvidenceDto {
  kind: VerificationEvidenceKind;
  /** rescan: run id of the re-scan; tests: sandbox run id; others: the re-scan run id. */
  ref: string | null;
  detail: Record<string, unknown>;
}

export interface VerificationDto {
  id: string;
  patchId: string;
  outcome: VerificationOutcome;
  rescanRunId: string | null;
  findingPresent: boolean | null;
  newFindingsCount: number | null;
  testsStatus: TestStatus;
  testsTotal: number | null;
  testsFailed: number | null;
  modeBUsed: boolean;
  evidence: VerificationEvidenceDto[];
  createdAt: string;
}

/** Pure decision used by the API and the worker tests. Single source of truth for outcome naming. */
export interface VerificationFacts {
  rescanCompleted: boolean;
  findingPresent: boolean;
  newFindingsCount: number;
  testsStatus: TestStatus;
  /** True when the baseline (pre-patch) test run passed, so a failure now is a regression. */
  baselineTestsPassed: boolean | null;
}

export function decideVerificationOutcome(f: VerificationFacts): VerificationOutcome {
  if (!f.rescanCompleted) return 'error'; // never claim anything without a re-scan
  if (f.findingPresent) return 'finding_remains';
  if (f.newFindingsCount > 0) return 'new_findings';
  if (f.testsStatus === 'failed') return f.baselineTestsPassed === false ? 'fix_applied' : 'regressed';
  if (f.testsStatus === 'passed') return 'verified';
  return 'fix_applied'; // not_run or unavailable
}

export interface PatchEfficacy {
  window: 'all_time' | 'last_90_days';
  patchesVerifiedOrFailed: number;
  verified: number;
  regressed: number;
  /** null when the denominator is 0: never show 0% for "no data". */
  verifiedPercent: number | null;
  regressionPercent: number | null;
  /** Patches that were applied but could not be verified (tests absent): reported separately, not as success. */
  fixAppliedUnverified: number;
}

// ----------------------------------------------------------------------------- requests
const Uuid = z.string().uuid();

export const ProposeTemplatePatchRequestSchema = z
  .object({
    findingId: Uuid,
    templateId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    /** Template parameters (e.g. target version). Validated by the template's own parameter schema. */
    params: z.record(z.string().max(200)).default({}),
    delivery: z.enum(PATCH_DELIVERIES).default('zip_bundle'),
  })
  .strict();
export type ProposeTemplatePatchRequest = z.infer<typeof ProposeTemplatePatchRequestSchema>;

export const ProposeAiPatchRequestSchema = z
  .object({
    findingId: Uuid,
    delivery: z.enum(PATCH_DELIVERIES).default('zip_bundle'),
  })
  .strict();
export type ProposeAiPatchRequest = z.infer<typeof ProposeAiPatchRequestSchema>;

export const ApprovePatchRequestSchema = z
  .object({
    reason: z.string().trim().min(PATCH_LIMITS.minReasonChars).max(PATCH_LIMITS.maxReasonChars),
    /** Must equal the sha256 of the diff the human actually saw: a patch changed after review cannot be approved. */
    diffSha256: z.string().regex(/^[0-9a-f]{64}$/),
    dependencyAck: z.boolean().default(false),
    extraPathAck: z.boolean().default(false),
  })
  .strict();
export type ApprovePatchRequest = z.infer<typeof ApprovePatchRequestSchema>;

export const RejectPatchRequestSchema = z
  .object({ reason: z.string().trim().min(PATCH_LIMITS.minReasonChars).max(PATCH_LIMITS.maxReasonChars) })
  .strict();
export type RejectPatchRequest = z.infer<typeof RejectPatchRequestSchema>;

export const RollbackPatchRequestSchema = RejectPatchRequestSchema;
export type RollbackPatchRequest = RejectPatchRequest;

/** Worker -> API: result of verify-fix. The API recomputes the outcome; the worker's claim is not trusted. */
export const VerificationResultRequestSchema = z
  .object({
    patchId: Uuid,
    rescanRunId: Uuid.nullable(),
    rescanCompleted: z.boolean(),
    findingPresent: z.boolean(),
    newFindingsCount: z.number().int().min(0).max(100_000),
    testsStatus: z.enum(TEST_STATUSES),
    testsTotal: z.number().int().min(0).max(1_000_000).nullable(),
    testsFailed: z.number().int().min(0).max(1_000_000).nullable(),
    baselineTestsPassed: z.boolean().nullable(),
    modeBUsed: z.boolean(),
    sandboxRunId: Uuid.nullable(),
  })
  .strict();
export type VerificationResultRequest = z.infer<typeof VerificationResultRequestSchema>;

/** API -> worker: what verify-fix needs. The diff is fetched through the internal endpoint, never queued. */
export interface VerifyFixJobData {
  patchId: string;
  orgId: string;
  /** The patch's snapshot_id: the worker token (scope 'sandbox') is bound to it, so it cannot act on another patch. */
  snapshotId: string;
  /** Decided by the API (flag + org opt-in + gate acknowledgement). The worker never decides this itself. */
  modeB: boolean;
}

/** Internal endpoint payload for the worker (GET /v1/internal/remediation/patches/:id/job). Text only. */
export interface VerifyFixJobSpec {
  patchId: string;
  findingFingerprint: string;
  findingModuleId: string;
  snapshotObjectKey: string;
  /** Patched content for every changed file (the API applied the diff; the worker never parses diffs). */
  files: Array<{ path: string; content: string }>;
  /** Fingerprints of every known finding in the project for the re-scanned modules (baseline for "new findings"). */
  baselineFingerprints: string[];
  /** Module ids to re-scan: deterministic modules relevant to the change (always includes '06'). */
  moduleIds: string[];
}

export interface FixTemplateSummary {
  id: string;
  title: string;
  moduleIds: string[];
  ruleIds: string[];
  /** Plain-language limits of the template (what it does not cover). */
  limits: string;
}

export interface PatchListResponse {
  patches: PatchDto[];
}
export interface PatchEventsResponse {
  events: PatchEventDto[];
}
/** Gate state for the page banner. Never leaks secrets. */
export interface RemediationStatusDto {
  featureEnabled: boolean; // FEATURE_AI_ENABLED gates L2 only; templates need no AI
  aiPatchesEnabled: boolean;
  modeBEnabled: boolean;
  remediationWriteEnabled: boolean;
  templates: FixTemplateSummary[];
}

/** Both windows are returned together so the page never has to guess which one it shows. */
export interface PatchEfficacyResponse {
  allTime: PatchEfficacy;
  last90Days: PatchEfficacy;
}

export interface VerifyRequestedResponse {
  queued: true;
  /** True when tests will be attempted (flag + org opt-in + gate acknowledgement). False means a re-scan only. */
  testsWillRun: boolean;
}
