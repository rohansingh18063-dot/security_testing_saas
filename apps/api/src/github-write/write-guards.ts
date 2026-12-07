import { CanActivate, HttpException, Injectable } from '@nestjs/common';
import {
  GITHUB_WRITE_BRANCH_PREFIX,
  WRITE_LIMITS,
  isAuditFixBranchName,
  isProtectedBranchName,
  isValidBranchName,
} from '@audit/shared';
import type { WriteRefusalCode } from '@audit/shared';
import { isRemediationWriteEnabled } from './github-write.config';
import type { ApprovedPatch, PatchFile } from './approved-patch.port';

/**
 * The write invariants as pure functions. Every function here THROWS a GithubWriteRefusal and has no side effects, so
 * tests can pin each invariant without a database or a network. The delivery service calls them in a fixed order
 * BEFORE the first GitHub request; the GitHub client calls the branch/token guards again on its own (defence in depth:
 * the client must not be able to write to a bad ref even if a caller forgets the service-level checks).
 */

const REFUSAL_STATUS: Partial<Record<WriteRefusalCode, number>> = {
  feature_disabled: 503,
  not_opted_in: 403,
  forbidden_role: 403,
  patch_not_found: 404,
};

const REFUSAL_MESSAGE: Record<WriteRefusalCode, string> = {
  feature_disabled: 'Opening pull requests is switched off on this platform.',
  not_opted_in: 'Your organisation has not allowed this app to write to GitHub. An owner can allow it on the Integrations page.',
  github_permission_missing: 'GitHub does not currently let this app create branches and pull requests. Accept the permission request on GitHub first.',
  patch_not_approved: 'This patch has no recorded approval from a person, so it cannot be sent to GitHub.',
  patch_not_found: 'That patch was not found.',
  patch_stale_base: 'The patch does not name a valid audited commit to start from.',
  branch_not_allowed: 'The target branch is not allowed. The app only creates new audit/fix branches.',
  path_not_allowed: 'The patch touches a file path the app will not write.',
  patch_too_large: 'The patch is larger than the allowed size.',
  ci_paths_need_confirmation: 'The patch changes build, CI or key files. Confirm that you reviewed those changes to continue.',
  not_a_github_project: 'This project is not linked to a GitHub repository.',
  installation_suspended: 'The GitHub connection is suspended.',
  already_in_progress: 'This patch is already being delivered. Try again in a few minutes.',
  branch_already_exists: 'A branch for this patch already exists on GitHub. The app never overwrites a branch.',
  forbidden_role: 'Only an organisation owner or the person who approved the patch can send it to GitHub.',
};

/** HTTP error with a stable machine code. Message is fixed text: it never echoes user, GitHub or patch content. */
export class GithubWriteRefusal extends HttpException {
  constructor(readonly code: WriteRefusalCode) {
    super({ code, message: REFUSAL_MESSAGE[code] }, REFUSAL_STATUS[code] ?? 409);
    this.name = 'GithubWriteRefusal';
  }
}

// ---------------------------------------------------------------------------------------------- flag

/** Invariant 1: nothing is written while FEATURE_REMEDIATION_WRITE_ENABLED is off. */
export function assertFeatureEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (!isRemediationWriteEnabled(env)) throw new GithubWriteRefusal('feature_disabled');
}

/** Route guard for the mutating write routes: with the flag off they answer 503 BEFORE body validation (a malformed body must not turn into a 400 that hides the switch). */
@Injectable()
export class RemediationWriteEnabledGuard implements CanActivate {
  canActivate(): boolean {
    assertFeatureEnabled();
    return true;
  }
}

// ---------------------------------------------------------------------------------------------- patch

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * Invariant 2: only a patch with status 'approved' AND a recorded human approval is delivered. 'Recorded' means the
 * approval row carries a user id and a timestamp; a patch whose approval is missing is refused even if its status
 * string says 'approved' (a status flipped by mistake cannot open a PR).
 */
export function assertApprovedPatch(patch: ApprovedPatch | null): asserts patch is ApprovedPatch {
  if (!patch) throw new GithubWriteRefusal('patch_not_found');
  const a = patch.approval;
  if (
    patch.status !== 'approved' ||
    !a ||
    !UUID_RE.test(a.userId) ||
    !Number.isFinite(Date.parse(a.approvedAt)) ||
    patch.findingIds.length < 1 ||
    patch.findingIds.length > 50 ||
    !patch.findingIds.every((f) => UUID_RE.test(f))
  ) {
    throw new GithubWriteRefusal('patch_not_approved');
  }
  if (!SHA_RE.test(patch.baseCommitSha)) throw new GithubWriteRefusal('patch_stale_base');
}

// ---------------------------------------------------------------------------------------------- branch

/**
 * Invariant 3: the ONLY branch the platform may create is audit/fix-<12 hex>. This rejects, in order: a name that is not
 * a valid git ref, anything outside the prefix/shape, a protected name, the base branch and the repo default branch.
 * `defaultBranch` is what GitHub reported for the repo, `baseBranch` what the PR targets.
 */
export function assertFixBranch(head: string, ctx: { defaultBranch: string; baseBranch: string }): void {
  const bad =
    !isValidBranchName(head) ||
    !head.startsWith(GITHUB_WRITE_BRANCH_PREFIX) ||
    !isAuditFixBranchName(head) ||
    isProtectedBranchName(head) ||
    head === ctx.defaultBranch ||
    head === ctx.baseBranch ||
    head.toLowerCase() === ctx.defaultBranch.toLowerCase();
  if (bad) throw new GithubWriteRefusal('branch_not_allowed');
}

/** The PR base is the repo default branch only (the PR is the only thing that ever points at it, and only as a proposal). */
export function assertBaseIsDefault(baseBranch: string, defaultBranch: string): void {
  if (!isValidBranchName(baseBranch) || baseBranch !== defaultBranch) throw new GithubWriteRefusal('branch_not_allowed');
}

/**
 * Invariant 4 (client level): the only ref the client may create is refs/heads/audit/fix-<12 hex>. There is no
 * "update ref" method at all in GithubWriteClient, so a force-push or a default-branch move cannot be expressed.
 */
export function assertCreatableRef(fullRef: string): void {
  const m = /^refs\/heads\/(.+)$/.exec(fullRef);
  if (!m || !isAuditFixBranchName(m[1]!)) throw new GithubWriteRefusal('branch_not_allowed');
}

// ---------------------------------------------------------------------------------------------- paths

const CI_PATH_PATTERNS: RegExp[] = [
  /^\.github\//i,
  /^\.gitlab-ci\.ya?ml$/i,
  /^\.circleci\//i,
  /^azure-pipelines\.ya?ml$/i,
  /^bitbucket-pipelines\.yml$/i,
  /^jenkinsfile$/i,
  /^\.travis\.yml$/i,
  // Key/secret-bearing files (docs/08 7.1 rule 3: only with extra confirmation). Same confirmation as CI files.
  /(^|\/)\.env(\.|$)/i,
  /\.(pem|key|p12|pfx|jks)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
];

/** True when the path needs the user's extra confirmation. Exported for the web hint and for tests. */
export function isSensitivePath(path: string): boolean {
  return CI_PATH_PATTERNS.some((re) => re.test(path));
}

/**
 * Path rules for every file of the patch. Rejected outright (no confirmation helps): absolute paths, backslashes,
 * control characters, '.', '..' or empty segments, anything inside .git (including NTFS/8.3 look-alikes), .gitmodules
 * (submodule redirection), over-long paths, duplicates (case-insensitively, repos can be checked out on case-insensitive
 * file systems) and binary-looking content. Sensitive paths (CI, env, keys) need `confirmed`.
 * Sizes are checked here as well as in 4b because this is the last check before bytes leave the platform.
 */
export function assertFilesAllowed(patch: Pick<ApprovedPatch, 'files' | 'touchesCiPaths'>, confirmed: boolean): void {
  const files = patch.files;
  if (files.length < 1 || files.length > WRITE_LIMITS.maxFiles) throw new GithubWriteRefusal('patch_too_large');
  const seen = new Set<string>();
  let total = 0;
  let sensitive = patch.touchesCiPaths;
  for (const f of files) {
    assertOnePath(f);
    const key = f.path.toLowerCase();
    if (seen.has(key)) throw new GithubWriteRefusal('path_not_allowed');
    seen.add(key);
    if (f.action === 'upsert') {
      if (typeof f.content !== 'string' || f.content.includes('\u0000')) throw new GithubWriteRefusal('path_not_allowed');
      const bytes = Buffer.byteLength(f.content, 'utf8');
      if (bytes > WRITE_LIMITS.maxFileBytes) throw new GithubWriteRefusal('patch_too_large');
      total += bytes;
    } else if (f.action !== 'delete' || f.content !== undefined) {
      throw new GithubWriteRefusal('path_not_allowed');
    }
    if (isSensitivePath(f.path)) sensitive = true;
  }
  if (total > WRITE_LIMITS.maxTotalBytes) throw new GithubWriteRefusal('patch_too_large');
  if (sensitive && !confirmed) throw new GithubWriteRefusal('ci_paths_need_confirmation');
}

function assertOnePath(f: PatchFile): void {
  const p = f.path;
  // eslint-disable-next-line no-control-regex
  if (typeof p !== 'string' || p.length < 1 || p.length > 500 || /[\u0000-\u001f\u007f\\]/.test(p) || p.startsWith('/')) {
    throw new GithubWriteRefusal('path_not_allowed');
  }
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') throw new GithubWriteRefusal('path_not_allowed');
    // '.git', '.git.', '.git ' (NTFS trims trailing dots/spaces) and 'git~1' (8.3 short name) all alias the git dir.
    if (/^\.git[ .]*$/i.test(seg) || /^git~\d+$/i.test(seg) || seg.toLowerCase() === '.gitmodules') {
      throw new GithubWriteRefusal('path_not_allowed');
    }
  }
  if (f.mode !== undefined && f.mode !== '100644' && f.mode !== '100755') throw new GithubWriteRefusal('path_not_allowed'); // no symlinks (120000) or submodules (160000)
}

// ---------------------------------------------------------------------------------------------- token

/** Exactly what the write token may be asked for. One repository, three permissions, nothing else. */
export interface WriteTokenRequest {
  repository_ids: [number];
  permissions: { contents: 'write'; pull_requests: 'write'; metadata: 'read' };
}

/** Invariant 5: a write token is always minted for ONE repository with the minimal permission map. */
export function buildWriteTokenRequest(githubRepoId: number): WriteTokenRequest {
  if (!Number.isSafeInteger(githubRepoId) || githubRepoId <= 0) throw new Error('githubRepoId must be a positive integer');
  return { repository_ids: [githubRepoId], permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } };
}

/** Re-checks a token request right before it is sent (a defence against a future caller building its own body). */
export function assertWriteTokenRequest(body: unknown): asserts body is WriteTokenRequest {
  const b = body as Partial<WriteTokenRequest> | null;
  const perms = b?.permissions as Record<string, unknown> | undefined;
  const ok =
    !!b &&
    Array.isArray(b.repository_ids) &&
    b.repository_ids.length === 1 &&
    Number.isSafeInteger(b.repository_ids[0]) &&
    (b.repository_ids[0] as number) > 0 &&
    !!perms &&
    Object.keys(perms).sort().join(',') === 'contents,metadata,pull_requests' &&
    perms.contents === 'write' &&
    perms.pull_requests === 'write' &&
    perms.metadata === 'read';
  if (!ok) throw new Error('write token request is not scoped to one repository with the minimal permissions');
}
