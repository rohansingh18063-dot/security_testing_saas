import { z } from 'zod';

/**
 * GitHub write scope (Phase 4, builder 4c): contracts shared by the API and the web.
 * Data shapes and pure helpers only; no GitHub call is made from this file.
 *
 * Product rules these shapes encode:
 *  - write access is an explicit per-org opt-in, never the default install;
 *  - the platform only ever creates a NEW branch named audit/fix-<12 hex> and opens a PR from it;
 *  - the PR says whether the patch is AI-generated and who approved it;
 *  - a PR record never carries a finding status: merging a PR does NOT resolve a finding (only a re-scan can).
 */

/** Every branch this platform creates starts with this. Nothing else may be created or touched. */
export const GITHUB_WRITE_BRANCH_PREFIX = 'audit/fix-';

/** Exact shape of a branch we create: prefix + first 12 hex chars of the patch uuid (no dashes). */
const FIX_BRANCH_RE = /^audit\/fix-[0-9a-f]{12}$/;

export function isAuditFixBranchName(name: string): boolean {
  return FIX_BRANCH_RE.test(name);
}

/** Deterministic branch name for a patch (deterministic = a retry hits the same ref, GitHub answers 422, we never overwrite). */
export function buildFixBranchName(patchId: string): string {
  const hex = patchId.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error('patchId must be a uuid');
  return `${GITHUB_WRITE_BRANCH_PREFIX}${hex.slice(0, 12)}`;
}

/**
 * Names that must never be a write target even if a bug or a request asked for them. This is a deny-list on top of
 * the stronger rule (the name must match audit/fix-<12 hex>); it exists so a future relaxation of that rule still
 * cannot reach a conventional protected branch. Case-insensitive.
 */
const PROTECTED_EXACT = new Set(['main', 'master', 'trunk', 'develop', 'development', 'dev', 'staging', 'stage', 'production', 'prod', 'head']);
const PROTECTED_PREFIXES = ['release/', 'releases/', 'hotfix/', 'refs/', 'heads/', 'tags/'];

export function isProtectedBranchName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return PROTECTED_EXACT.has(n) || PROTECTED_PREFIXES.some((p) => n.startsWith(p));
}

/** Lifecycle of one delivery. 'merged' is terminal. History rows are append-only (see migration 0025). */
export const PR_STATUSES = ['creating_branch', 'branch_created', 'pr_open', 'merged', 'closed_unmerged', 'failed'] as const;
export const PrStatusSchema = z.enum(PR_STATUSES);
export type PrStatus = z.infer<typeof PrStatusSchema>;

/** Plain-language labels for the web. 'merged' deliberately does not say 'fixed' or 'resolved'. */
export const PR_STATUS_LABEL: Record<PrStatus, string> = {
  creating_branch: 'Creating the branch',
  branch_created: 'Branch created, pull request not opened yet',
  pr_open: 'Pull request open, waiting for your review',
  merged: 'Merged by your team. Not verified until the next re-scan.',
  closed_unmerged: 'Closed without merging',
  failed: 'Could not be delivered',
};

/** Where the patch text came from. Drives the exact disclosure sentence in the PR body and in the UI. */
// Renamed from PatchOrigin(Schema) in review: 4b's remediation.ts already exports `PatchOrigin` and both files are
// re-exported with `export *`, which would be a duplicate-export compile error.
export const WritePatchOriginSchema = z.enum(['ai', 'template']);
export type WritePatchOrigin = z.infer<typeof WritePatchOriginSchema>;

/** Disclosure sentence required by the product rules. `approver` must already be sanitised text (see api pr-body.ts). */
export function prDisclosure(origin: WritePatchOrigin, approver: string): string {
  return origin === 'ai'
    ? `AI-generated patch, human approved by ${approver}`
    : `Template-generated patch (deterministic, no AI), human approved by ${approver}`;
}

/** Version of the acknowledgement text below. Stored with the opt-in so we know exactly what the owner agreed to. */
export const WRITE_ACK_VERSION = '2026-12-v1';

/** Shown in the web before the owner opts in; the SAME text is what ackVersion refers to. Plain language. */
export const WRITE_ACK_TEXT =
  'I allow this app to create a new branch and open a pull request in repositories I choose, using only a patch a person on my team approved. ' +
  'The app will never push to the default branch, never force-push, and never merge. I can switch this off here and on GitHub at any time.';

// ----------------------------------------------------------------------------- opt-in

export const WriteOptInStateSchema = z.enum([
  'disabled_by_platform', // FEATURE_REMEDIATION_WRITE_ENABLED is off
  'not_opted_in',
  'requested', // owner asked; waiting for GitHub-side permission acceptance
  'active', // owner opted in AND GitHub currently reports contents:write + pull_requests:write
  'permission_missing', // owner opted in but GitHub no longer reports both write permissions
  'revoked',
]);
export type WriteOptInState = z.infer<typeof WriteOptInStateSchema>;

export const GithubWriteStatusDtoSchema = z.object({
  installationId: z.string().uuid(),
  featureEnabled: z.boolean(),
  state: WriteOptInStateSchema,
  /** What GitHub reported on the last live check; null if the check was not made (feature off, GitHub unreachable). */
  githubPermissions: z.object({ contents: z.enum(['read', 'write', 'none']), pullRequests: z.enum(['read', 'write', 'none']) }).nullable(),
  optedInAt: z.string().max(40).nullable(),
  optedInByUserId: z.string().uuid().nullable(),
  ackVersion: z.string().max(40).nullable(),
  /** Link the owner follows on GitHub to accept the extra permissions. Only set while state = 'requested'. */
  upgradeUrl: z.string().url().nullable(),
});
export type GithubWriteStatusDto = z.infer<typeof GithubWriteStatusDtoSchema>;

export const WriteOptInRequestSchema = z
  .object({
    installationId: z.string().uuid(),
    acknowledged: z.literal(true),
    ackVersion: z.literal(WRITE_ACK_VERSION),
  })
  .strict();
export type WriteOptInRequest = z.infer<typeof WriteOptInRequestSchema>;

export const WriteInstallationRefSchema = z.object({ installationId: z.string().uuid() }).strict();
export type WriteInstallationRef = z.infer<typeof WriteInstallationRefSchema>;

// ----------------------------------------------------------------------------- delivery

/** Body of POST remediation/patches/:patchId/pull-request. Empty unless the patch touches CI files (extra confirmation). */
export const CreatePullRequestRequestSchema = z.object({ confirmCiPaths: z.boolean().optional() }).strict();
export type CreatePullRequestRequest = z.infer<typeof CreatePullRequestRequestSchema>;

export const PrHistoryEntryDtoSchema = z.object({
  status: PrStatusSchema,
  at: z.string().max(40),
  /** Fixed reason code, never GitHub text. */
  reason: z.string().max(80).nullable(),
});

export const RemediationPrDtoSchema = z.object({
  id: z.string().uuid(),
  patchId: z.string().uuid(),
  projectId: z.string().uuid(),
  findingIds: z.array(z.string().uuid()).min(1).max(50),
  repoFullName: z.string().max(300),
  baseBranch: z.string().max(255),
  baseCommitSha: z.string().regex(/^[0-9a-f]{40}$/),
  headBranch: z.string().max(255),
  headCommitSha: z.string().regex(/^[0-9a-f]{40}$/).nullable(),
  prNumber: z.number().int().positive().nullable(),
  /** Built by the API from repoFullName + prNumber (https://github.com/<owner>/<repo>/pull/<n>); null before the PR exists. */
  prUrl: z.string().url().nullable(),
  patchOrigin: WritePatchOriginSchema,
  approvedByUserId: z.string().uuid(),
  approvedAt: z.string().max(40),
  status: PrStatusSchema,
  statusLabel: z.string().max(120),
  history: z.array(PrHistoryEntryDtoSchema).max(200),
  createdAt: z.string().max(40),
});
export type RemediationPrDto = z.infer<typeof RemediationPrDtoSchema>;

/** Stable machine codes for refusals; the web maps them to plain sentences. */
export const WRITE_REFUSAL_CODES = [
  'feature_disabled',
  'not_opted_in',
  'github_permission_missing',
  'patch_not_approved',
  'patch_not_found',
  'patch_stale_base',
  'branch_not_allowed',
  'path_not_allowed',
  'patch_too_large',
  'ci_paths_need_confirmation',
  'not_a_github_project',
  'installation_suspended',
  'already_in_progress',
  'branch_already_exists',
  'forbidden_role',
] as const;
export type WriteRefusalCode = (typeof WRITE_REFUSAL_CODES)[number];

/** Hard limits for one delivery (mirrors pre-apply validation in docs/08 7.1 rule 3; 4b enforces the same on the patch). */
export const WRITE_LIMITS = {
  maxFiles: 50,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 5 * 1024 * 1024,
} as const;
