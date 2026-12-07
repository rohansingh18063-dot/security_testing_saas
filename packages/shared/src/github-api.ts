import { z } from 'zod';
import { IngestManifestSchema } from './ingest.js';

/**
 * GitHub integration contracts (Phase 2, workstream A).
 * Everything here is data shape only; no GitHub call is made from this file.
 * Strings that come from GitHub or from a user are length-capped and, where they
 * end up in a git command line or a queue payload, strictly character-validated.
 */

/** Queue name used by the API (producer) and the audit worker (consumer). */
export const GITHUB_INGEST_QUEUE = 'github-ingest';

/** Maximum commits kept when a history bundle is produced. */
export const GITHUB_HISTORY_COMMIT_CAP = 20000;

/** A git commit SHA-1: exactly 40 lowercase hex characters. */
export const CommitShaSchema = z
  .string()
  .regex(/^[0-9a-f]{40}$/, 'must be a 40-character lowercase hex commit SHA');

/** First 7 characters, for display ("pinned to a1b2c3d"). */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/**
 * GitHub login rule (as remembered from GitHub's documentation, not re-verified):
 * letters, digits and hyphens, max 39 chars, no leading/trailing hyphen. This is an
 * injection filter, not an identity check; GitHub is the authority on what exists.
 */
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
/** Repo name: letters, digits, '.', '_' and '-', up to 100 chars; '.' and '..' are not names. */
const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function isValidRepoFullName(value: string): boolean {
  if (value.length > 140) return false;
  const parts = value.split('/');
  if (parts.length !== 2) return false;
  const [owner, name] = parts as [string, string];
  if (!OWNER_RE.test(owner)) return false;
  if (!REPO_NAME_RE.test(name) || name === '.' || name === '..') return false;
  return true;
}

/** "owner/name" with only the characters GitHub allows. */
export const RepoFullNameSchema = z
  .string()
  .max(140)
  .refine(isValidRepoFullName, 'must look like owner/name using only letters, digits, . _ -');

/**
 * Branch name safe to hand to git as an argument. Mirrors the git check-ref-format
 * rules we can state with confidence, plus: never starts with '-' (option injection)
 * and no control characters or spaces.
 */
export function isValidBranchName(value: string): boolean {
  if (value.length < 1 || value.length > 255) return false;
  if (value.startsWith('-') || value.startsWith('/') || value.endsWith('/')) return false;
  if (value.endsWith('.') || value.endsWith('.lock')) return false;
  if (value.includes('..') || value.includes('//') || value.includes('@{')) return false;
  if (value === '@') return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(value)) return false;
  return value
    .split('/')
    .every((seg) => seg.length > 0 && !seg.startsWith('.') && !seg.endsWith('.lock'));
}

export const BranchNameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(isValidBranchName, 'is not a valid git branch name');

/**
 * GitHub numeric ids travel as decimal strings (so JSON never rounds them).
 * Digits only, max 20.
 */
const GithubNumericIdSchema = z.string().regex(/^[0-9]{1,20}$/, 'must be a numeric id');

const PermissionLevel3 = z.enum(['read', 'write', 'none']);

/** Permissions the installed App holds. Shown in the UI as 'Read only' vs 'Can write branches'. */
export const GithubPermissionsSchema = z.object({
  contents: PermissionLevel3,
  metadata: z.enum(['read', 'none']),
  pullRequests: PermissionLevel3,
});

export const GithubInstallationDtoSchema = z.object({
  /** Our row id (uuid) as string; GitHub's installation id is not exposed to the browser. */
  id: z.string().min(1).max(64),
  accountLogin: z.string().min(1).max(100),
  accountType: z.enum(['User', 'Organization']),
  repositorySelection: z.enum(['all', 'selected']),
  permissions: GithubPermissionsSchema,
  createdAt: z.string().max(40),
});
export type GithubInstallationDto = z.infer<typeof GithubInstallationDtoSchema>;

export const GithubRepoDtoSchema = z.object({
  /** GitHub repository id (numeric, as string). */
  id: GithubNumericIdSchema,
  fullName: RepoFullNameSchema,
  defaultBranch: z.string().min(1).max(255),
  private: z.boolean(),
  installationId: z.string().min(1).max(64),
});
export type GithubRepoDto = z.infer<typeof GithubRepoDtoSchema>;

export const GithubBranchDtoSchema = z.object({
  name: z.string().min(1).max(255),
  sha: CommitShaSchema,
});
export type GithubBranchDto = z.infer<typeof GithubBranchDtoSchema>;

export const GithubCommitDtoSchema = z.object({
  sha: CommitShaSchema,
  /** First line of the commit message only, max 200 chars. Render as text. */
  message: z.string().max(200),
  authoredAt: z.string().max(40),
});
export type GithubCommitDto = z.infer<typeof GithubCommitDtoSchema>;

/** Normalises a raw commit message to the DTO rule: first line, max 200 chars. */
export function firstLineOfMessage(message: string): string {
  const line = message.split(/\r?\n/, 1)[0] ?? '';
  return line.length > 200 ? line.slice(0, 200) : line;
}

export const ProjectFromGithubRequestSchema = z.object({
  installationId: z.string().min(1).max(64),
  repoId: GithubNumericIdSchema,
  branch: BranchNameSchema,
});
export type ProjectFromGithubRequest = z.infer<typeof ProjectFromGithubRequestSchema>;

export const SyncRequestSchema = z.object({
  branch: BranchNameSchema.optional(),
  commitSha: CommitShaSchema.optional(),
});
export type SyncRequest = z.infer<typeof SyncRequestSchema>;

export const GithubInstallUrlResponseSchema = z.object({ url: z.string().url().max(2048) });
export type GithubInstallUrlResponse = z.infer<typeof GithubInstallUrlResponseSchema>;

export const AutoSyncRequestSchema = z.object({ autoSync: z.boolean() });
export type AutoSyncRequest = z.infer<typeof AutoSyncRequestSchema>;

/**
 * Queue payload. workerToken is a short-lived, scope-'github' credential for the
 * internal endpoints; it must never be logged. The clone token is NOT in the job:
 * the worker fetches it from the API right before cloning.
 */
export interface GithubIngestJobData {
  projectId: string;
  orgId: string;
  installationId: string;
  repoFullName: string;
  commitSha: string;
  workerToken: string;
  /** Optional addition beyond the fixed contract; consumers must tolerate absence. */
  wantHistory?: boolean;
}

export const GithubIngestJobDataSchema = z.object({
  projectId: z.string().uuid(),
  orgId: z.string().uuid(),
  installationId: z.string().min(1).max(64),
  repoFullName: RepoFullNameSchema,
  commitSha: CommitShaSchema,
  workerToken: z.string().min(1).max(4096),
  wantHistory: z.boolean().optional(),
});

export const CloneTokenRequestSchema = z.object({ projectId: z.string().uuid() });
export type CloneTokenRequest = z.infer<typeof CloneTokenRequestSchema>;

export interface CloneTokenResponse {
  /** Secret. Never log, never store, never show. */
  token: string;
  expiresAt: string;
}

export const GithubIngestResultRequestSchema = z
  .object({
    projectId: z.string().uuid(),
    commitSha: CommitShaSchema,
    status: z.enum(['accepted', 'rejected', 'error']),
    manifest: IngestManifestSchema.optional(),
    snapshot: z
      .object({
        objectKey: z.string().min(1).max(512),
        contentHash: z.string().regex(/^[0-9a-f]{64}$/),
        fileCount: z.number().int().nonnegative(),
        totalBytes: z.number().int().nonnegative(),
      })
      .optional(),
    history: z
      .object({
        bundleObjectKey: z.string().min(1).max(512),
        commitCount: z.number().int().nonnegative().max(GITHUB_HISTORY_COMMIT_CAP),
        truncated: z.boolean(),
      })
      .nullable()
      .optional(),
    avResult: z.enum(['clean', 'infected', 'not_run']),
    /** Plain text, no secrets. Capped so a hostile repo cannot bloat the audit log. */
    errorMessage: z.string().max(500).optional(),
  })
  .superRefine((r, ctx) => {
    // An accepted ingest must carry the snapshot and manifest and a clean scan.
    if (r.status === 'accepted') {
      if (!r.snapshot)
        ctx.addIssue({ code: 'custom', path: ['snapshot'], message: 'required when accepted' });
      if (!r.manifest)
        ctx.addIssue({ code: 'custom', path: ['manifest'], message: 'required when accepted' });
      if (r.avResult !== 'clean')
        ctx.addIssue({ code: 'custom', path: ['avResult'], message: 'must be clean when accepted' });
    }
    if (r.status === 'rejected' && !r.manifest && r.avResult !== 'infected')
      ctx.addIssue({
        code: 'custom',
        path: ['manifest'],
        message: 'a rejection needs a manifest or an infected scan',
      });
    if (r.status === 'error' && !r.errorMessage)
      ctx.addIssue({ code: 'custom', path: ['errorMessage'], message: 'required when status is error' });
  });
export type GithubIngestResultRequest = z.infer<typeof GithubIngestResultRequestSchema>;

/** Environment variable names for the integration (rules in integration/a1-shared-github.md). */
export const GITHUB_ENV_VARS = [
  'GITHUB_APP_ID',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_WEBHOOK_SECRET',
  'GITHUB_STATE_SECRET',
  'GITHUB_API_BASE',
] as const;

/** Plain-language label for the permission level (docs/09 section 4.11). */
export function permissionLabel(p: {
  contents: 'read' | 'write' | 'none';
  pullRequests: 'read' | 'write' | 'none';
}): string {
  return p.contents === 'write' || p.pullRequests === 'write' ? 'Can write branches' : 'Read only';
}

/**
 * Fixed reason codes of the install callback redirect (?github=error&reason=<code>), incl. the ownership-proof
 * outcomes added with migration 0035: 'proof_required' (no OAuth code came back) and 'proof_failed' (the GitHub
 * user could not be shown to control the installation).
 */
export const GITHUB_CALLBACK_REASONS = [
  'forbidden',
  'invalid_state',
  'invalid_installation',
  'not_found',
  'conflict',
  'proof_required',
  'proof_failed',
  'github_error',
] as const;
export type GithubCallbackReason = (typeof GITHUB_CALLBACK_REASONS)[number];
