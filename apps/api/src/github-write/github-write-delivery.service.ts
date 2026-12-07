import { ConflictException, HttpException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { PR_STATUS_LABEL, buildFixBranchName } from '@audit/shared';
import type { CreatePullRequestRequest, WritePatchOrigin as PatchOrigin, PrStatus, RemediationPrDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { GithubApiError } from '../github/github-app.client';
import { getGithubConfig } from '../github/github.config';
import { isUuid, mapGithubError } from '../github/github-support';
import { APPROVED_PATCH_SOURCE, REMEDIATION_STATE_SINK } from './approved-patch.port';
import type { ApprovedPatch, ApprovedPatchSource, RemediationStateSink } from './approved-patch.port';
import { DELIVERY_CLAIM_STALE_MS } from './github-write.config';
import { GithubWriteClient } from './github-write.client';
import type { TreeEntry } from './github-write.client';
import { GithubWriteOptInService } from './github-write-optin.service';
import { buildCommitMessage, buildPrBody, buildPrTitle } from './pr-body';
import { insertWriteAudit } from './write-audit';
import { assertApprovedPatch, assertFeatureEnabled, assertFilesAllowed, assertFixBranch, GithubWriteRefusal } from './write-guards';

interface TargetRow {
  repo_row_id: string;
  github_repo_id: string;
  full_name: string;
  installation_row_id: string;
}

export interface PrRow {
  id: string;
  patch_id: string;
  project_id: string;
  finding_ids: string[];
  repo_row_id: string;
  full_name: string;
  base_branch: string;
  base_commit_sha: string;
  head_branch: string;
  head_commit_sha: string | null;
  pr_number: number | null;
  patch_origin: PatchOrigin;
  approved_by_user_id: string;
  approved_at: Date;
  current_status: PrStatus;
  status_changed_at: Date;
  created_at: Date;
}

interface HistoryRow {
  status: PrStatus;
  created_at: Date;
  reason: string | null;
}

const PR_SELECT = `
  SELECT p.id, p.patch_id, p.project_id, p.finding_ids, p.repo_row_id, r.full_name, p.base_branch, p.base_commit_sha,
         p.head_branch, p.head_commit_sha, p.pr_number, p.patch_origin, p.approved_by_user_id, p.approved_at,
         p.current_status, p.status_changed_at, p.created_at
    FROM remediation_prs p
    JOIN github_repos r ON r.id = p.repo_row_id AND r.org_id = p.org_id`;

/** Pure mapping, exported for tests. prUrl is only built for github.com (a GitHub Enterprise host is not assumed). */
export function toPrDto(row: PrRow, history: HistoryRow[], apiBase: string): RemediationPrDto {
  return {
    id: row.id,
    patchId: row.patch_id,
    projectId: row.project_id,
    findingIds: row.finding_ids,
    repoFullName: row.full_name,
    baseBranch: row.base_branch,
    baseCommitSha: row.base_commit_sha,
    headBranch: row.head_branch,
    headCommitSha: row.head_commit_sha,
    prNumber: row.pr_number,
    prUrl: row.pr_number && apiBase === 'https://api.github.com' ? `https://github.com/${row.full_name}/pull/${row.pr_number}` : null,
    patchOrigin: row.patch_origin,
    approvedByUserId: row.approved_by_user_id,
    approvedAt: row.approved_at.toISOString(),
    status: row.current_status,
    statusLabel: PR_STATUS_LABEL[row.current_status],
    history: history.map((h) => ({ status: h.status, at: h.created_at.toISOString(), reason: h.reason })),
    createdAt: row.created_at.toISOString(),
  };
}

/** Fixed reason code stored in history: never GitHub text, never an exception message. */
export function reasonCode(err: unknown): string {
  if (err instanceof GithubWriteRefusal) return err.code;
  if (err instanceof GithubApiError) return `github_${err.status || 'network'}`;
  return 'internal_error';
}

const DONE: ReadonlySet<PrStatus> = new Set<PrStatus>(['pr_open', 'merged', 'closed_unmerged']);

/**
 * Delivers an approved patch as a NEW branch plus a pull request.
 *
 * Order of work (each step can only make the next one harder to misuse):
 *   A. [db]      load patch, require 'approved' + recorded approval, role, path/size rules, org opt-in recorded
 *   B. [network] GitHub still reports write permission; mint a one-repo token; the repo is the project's repo;
 *                the audited commit exists
 *   C. [db]      claim the delivery (unique per patch, row lock, stale-claim rule) and write 'creating_branch'
 *   D. [network] blobs -> tree (base = audited commit's tree) -> commit (parent = audited commit) -> CREATE branch ref
 *   E. [db]      record head sha + 'branch_created'
 *   F. [network] open the PR into the default branch
 *   G. [db]      record PR number + 'pr_open' + audit row
 * Any error after C records 'failed' with a fixed reason code and rethrows a plain 4xx. A failed or half-done delivery
 * can be retried: the row (unique per patch) is reused and never overwrites an existing branch.
 *
 * KNOWN LIMITS (documented, not hidden): if the process dies between D and E (branch created, not recorded) or between F
 * and G (PR opened, not recorded), the retry gets 422 from GitHub and reports branch_already_exists / a failed delivery.
 * The platform never deletes or moves a branch itself; the owner removes the stray branch or links the PR by hand.
 */
@Injectable()
export class GithubWriteDeliveryService {
  constructor(
    private readonly db: DbService,
    private readonly optin: GithubWriteOptInService,
    private readonly gh: GithubWriteClient,
    @Inject(APPROVED_PATCH_SOURCE) private readonly patches: ApprovedPatchSource,
    @Optional() @Inject(REMEDIATION_STATE_SINK) private readonly sink?: RemediationStateSink,
  ) {}

  async deliver(user: AuthUser, patchId: string, body: CreatePullRequestRequest): Promise<RemediationPrDto> {
    assertFeatureEnabled(); // invariant 1, before any query
    if (!isUuid(patchId)) throw new GithubWriteRefusal('patch_not_found');
    const ctx = { orgId: user.orgId, userId: user.userId };

    // ---- A: database-only checks
    const a = await this.db.withTenant(ctx, async (client) => {
      const patch = await this.patches.load(client, user.orgId, patchId);
      assertApprovedPatch(patch); // invariant 2: no approved patch, no write
      if (user.role !== 'owner' && user.userId !== patch.approval!.userId) throw new GithubWriteRefusal('forbidden_role');
      const target = await this.loadTarget(client, user.orgId, patch.projectId);
      assertFilesAllowed(patch, body.confirmCiPaths === true);
      const { githubInstallationId } = await this.optin.assertOptedIn(client, user.orgId, target.installation_row_id);
      const existing = await this.findByPatch(client, user.orgId, patch.patchId);
      return { patch, target, githubInstallationId, existing };
    });
    // Idempotent: a delivery that already reached GitHub is returned as is, with no GitHub call and no new row.
    if (a.existing && DONE.has(a.existing.current_status)) return this.dto(ctx, a.existing);

    const { patch, target } = a;
    // ---- B: network checks (outside any transaction)
    await this.optin.assertLiveWrite(a.githubInstallationId);
    let token: string; // secret: local only, never logged, never stored, never in an error
    let base: string;
    let baseTreeSha: string;
    try {
      token = await this.gh.mintWriteToken(a.githubInstallationId, Number(target.github_repo_id)); // invariant 5: one repo
      const repo = await this.gh.getRepo(token, target.full_name);
      if (repo.id !== Number(target.github_repo_id)) throw new GithubWriteRefusal('not_a_github_project');
      base = repo.defaultBranch;
      baseTreeSha = await this.gh.getCommitTree(token, target.full_name, patch.baseCommitSha);
    } catch (err) {
      throw this.mapWriteError(err, 'pre');
    }
    const head = buildFixBranchName(patch.patchId);
    assertFixBranch(head, { defaultBranch: base, baseBranch: base }); // invariant 3 at service level (client re-checks)

    // ---- C: claim
    const claim = await this.db.withTenant(ctx, (client) => this.claim(client, user, patch, target, base, head));
    if (claim.done) return this.dto(ctx, claim.row);

    try {
      let headSha = claim.row.head_commit_sha;
      // ---- D: commit + branch (skipped on resume: the branch already exists and is recorded)
      if (!headSha) {
        const entries: TreeEntry[] = [];
        for (const f of patch.files) {
          if (f.action === 'delete') entries.push({ path: f.path, mode: '100644', sha: null });
          else entries.push({ path: f.path, mode: f.mode ?? '100644', sha: await this.gh.createBlob(token, target.full_name, f.content!) });
        }
        const treeSha = await this.gh.createTree(token, target.full_name, baseTreeSha, entries);
        headSha = await this.gh.createCommit(token, target.full_name, buildCommitMessage(patch), treeSha, patch.baseCommitSha);
        await this.gh.createBranch(token, target.full_name, head, headSha, { defaultBranch: base });
      }
      // ---- E
      const newHead = claim.row.head_commit_sha ? null : headSha;
      await this.db.withTenant(ctx, (client) => this.recordBranch(client, user, claim.row.id, newHead, claim.row.head_commit_sha ? 'resumed' : null));
      // ---- F
      const pr = await this.gh.createPullRequest(token, target.full_name, {
        title: buildPrTitle(patch.findingIds.length),
        body: buildPrBody(patch),
        head,
        base,
      });
      // ---- G
      await this.db.withTenant(ctx, async (client) => {
        await client.query(
          `UPDATE remediation_prs SET pr_number = $3 WHERE id = $1 AND org_id = $2 AND pr_number IS NULL`,
          [claim.row.id, user.orgId, pr.number],
        );
        await this.history(client, user.orgId, claim.row.id, 'pr_open', { actor: user.userId });
        await insertWriteAudit(client, {
          orgId: user.orgId,
          userId: user.userId,
          action: 'remediation.pr_opened',
          resourceType: 'remediation_pr',
          resourceId: claim.row.id,
          metadata: { prNumber: pr.number, findingCount: patch.findingIds.length, origin: patch.origin },
        });
        await this.sink?.onDelivery(client, { orgId: user.orgId, patchId: patch.patchId, status: 'pr_open', prNumber: pr.number });
      });
    } catch (err) {
      await this.recordFailure(ctx, user, claim.row.id, patch.patchId, err);
      throw this.mapWriteError(err, 'write');
    }
    return this.getByPatch(user, patch.patchId);
  }

  async getByPatch(user: AuthUser, patchId: string): Promise<RemediationPrDto> {
    if (!isUuid(patchId)) throw new NotFoundException('No pull request for this patch');
    const ctx = { orgId: user.orgId, userId: user.userId };
    const row = await this.db.withTenant(ctx, (client) => this.findByPatch(client, user.orgId, patchId));
    if (!row) throw new NotFoundException('No pull request for this patch');
    return this.dto(ctx, row);
  }

  async listForProject(user: AuthUser, projectId: string): Promise<{ pullRequests: RemediationPrDto[] }> {
    if (!isUuid(projectId)) throw new NotFoundException('Project not found');
    const ctx = { orgId: user.orgId, userId: user.userId };
    const rows = await this.db.withTenant(ctx, async (client) => {
      const r = await client.query<PrRow>(`${PR_SELECT} WHERE p.org_id = $1 AND p.project_id = $2 ORDER BY p.created_at DESC LIMIT 100`, [
        user.orgId,
        projectId,
      ]);
      return r.rows;
    });
    const apiBase = getGithubConfig().apiBase;
    // Lists carry the current status only; the full history is on the single-record endpoint.
    return { pullRequests: rows.map((r) => toPrDto(r, [], apiBase)) };
  }

  // ------------------------------------------------------------------------------------------ internals

  private async loadTarget(client: PoolClient, orgId: string, projectId: string): Promise<TargetRow> {
    const r = await client.query<TargetRow>(
      `SELECT r.id AS repo_row_id, r.github_repo_id::text AS github_repo_id, r.full_name, r.installation_row_id
         FROM projects p
         JOIN github_repos r ON r.id = p.github_repo_row_id AND r.org_id = p.org_id
        WHERE p.id = $1 AND p.org_id = $2 AND p.source_type = 'github'`,
      [projectId, orgId],
    );
    if (!r.rows[0]) throw new GithubWriteRefusal('not_a_github_project'); // ZIP projects have no PR target (docs/08 7.1 rule 7)
    return r.rows[0];
  }

  private async findByPatch(client: PoolClient, orgId: string, patchId: string): Promise<PrRow | null> {
    const r = await client.query<PrRow>(`${PR_SELECT} WHERE p.org_id = $1 AND p.patch_id = $2`, [orgId, patchId]);
    return r.rows[0] ?? null;
  }

  private async dto(ctx: { orgId: string; userId: string }, row: PrRow): Promise<RemediationPrDto> {
    const history = await this.db.withTenant(ctx, async (client) => {
      const r = await client.query<HistoryRow>(
        `SELECT status, created_at, reason FROM remediation_pr_status_history
          WHERE org_id = $1 AND pr_id = $2 ORDER BY created_at, id LIMIT 200`,
        [ctx.orgId, row.id],
      );
      return r.rows;
    });
    return toPrDto(row, history, getGithubConfig().apiBase);
  }

  private async history(
    client: PoolClient,
    orgId: string,
    prId: string,
    status: PrStatus,
    o: { actor: string | null; reason?: string | null; delivery?: string | null; mergeSha?: string | null },
  ): Promise<void> {
    // The DB trigger rejects an illegal transition and keeps remediation_prs.current_status in step.
    await client.query(
      `INSERT INTO remediation_pr_status_history (org_id, pr_id, status, reason, actor_user_id, github_delivery, merge_commit_sha)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [orgId, prId, status, o.reason ?? null, o.actor, o.delivery ?? null, o.mergeSha ?? null],
    );
  }

  /** Step C. Creates the record (first attempt) or takes over a failed / resumable / stale one, under a row lock. */
  private async claim(
    client: PoolClient,
    user: AuthUser,
    patch: ApprovedPatch,
    target: TargetRow,
    base: string,
    head: string,
  ): Promise<{ done: true; row: PrRow } | { done: false; row: PrRow }> {
    const ins = await client.query<{ id: string }>(
      `INSERT INTO remediation_prs
         (org_id, project_id, patch_id, finding_ids, repo_row_id, installation_row_id, base_branch, base_commit_sha, head_branch,
          patch_origin, approved_by_user_id, approved_at, requested_by_user_id)
       VALUES ($1, $2, $3, $4::uuid[], $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (org_id, patch_id) DO NOTHING
       RETURNING id`,
      [
        user.orgId,
        patch.projectId,
        patch.patchId,
        patch.findingIds,
        target.repo_row_id,
        target.installation_row_id,
        base,
        patch.baseCommitSha,
        head,
        patch.origin,
        patch.approval!.userId,
        patch.approval!.approvedAt,
        user.userId,
      ],
    );
    if (ins.rows[0]) {
      await this.history(client, user.orgId, ins.rows[0].id, 'creating_branch', { actor: user.userId });
      await insertWriteAudit(client, {
        orgId: user.orgId,
        userId: user.userId,
        action: 'remediation.pr_delivery_started',
        resourceType: 'remediation_pr',
        resourceId: ins.rows[0].id,
        metadata: { findingCount: patch.findingIds.length, origin: patch.origin },
      });
      const row = await this.findByPatch(client, user.orgId, patch.patchId);
      return { done: false, row: row! };
    }

    const locked = await client.query<PrRow>(`${PR_SELECT} WHERE p.org_id = $1 AND p.patch_id = $2 FOR UPDATE OF p`, [user.orgId, patch.patchId]);
    const row = locked.rows[0]!;
    // The patch is immutable, so a different repo or base commit means the project was re-linked: do not mix them.
    if (row.repo_row_id !== target.repo_row_id || row.base_commit_sha !== patch.baseCommitSha) throw new GithubWriteRefusal('not_a_github_project');
    if (DONE.has(row.current_status)) return { done: true, row };
    if (row.current_status === 'creating_branch' && Date.now() - row.status_changed_at.getTime() < DELIVERY_CLAIM_STALE_MS) {
      throw new GithubWriteRefusal('already_in_progress');
    }
    // failed | branch_created | stale creating_branch: take over (the DB trigger allows each of these -> creating_branch).
    await this.history(client, user.orgId, row.id, 'creating_branch', {
      actor: user.userId,
      reason: row.current_status === 'creating_branch' ? 'stale_retake' : 'retry',
    });
    return { done: false, row };
  }

  /** Step E: head sha (set once) and 'branch_created'. newHeadSha is null on resume (already recorded). */
  private async recordBranch(client: PoolClient, user: AuthUser, prId: string, newHeadSha: string | null, reason: string | null): Promise<void> {
    if (newHeadSha) {
      await client.query(`UPDATE remediation_prs SET head_commit_sha = $3 WHERE id = $1 AND org_id = $2 AND head_commit_sha IS NULL`, [
        prId,
        user.orgId,
        newHeadSha,
      ]);
    }
    await this.history(client, user.orgId, prId, 'branch_created', { actor: user.userId, reason });
  }

  /** Records 'failed' with a fixed code. Never throws: it must not mask the original error. */
  private async recordFailure(
    ctx: { orgId: string; userId: string },
    user: AuthUser,
    prId: string,
    patchId: string,
    err: unknown,
  ): Promise<void> {
    try {
      await this.db.withTenant(ctx, async (client) => {
        const reason = reasonCode(err);
        await this.history(client, user.orgId, prId, 'failed', { actor: user.userId, reason });
        await insertWriteAudit(client, {
          orgId: user.orgId,
          userId: user.userId,
          action: 'remediation.pr_delivery_failed',
          resourceType: 'remediation_pr',
          resourceId: prId,
          metadata: { reason },
        });
        await this.sink?.onDelivery(client, { orgId: user.orgId, patchId, status: 'failed', prNumber: null });
      });
    } catch {
      /* the original error is the one the caller needs; a failed bookkeeping write is retried by the next attempt's claim */
    }
  }

  /**
   * Plain 4xx for the browser. Refusals pass through; GitHub 401/403 on a write become a write-specific hint (the live
   * mapper's text talks about reading); everything else uses the live mapper (never forwards GitHub's message).
   */
  private mapWriteError(err: unknown, stage: 'pre' | 'write'): unknown {
    if (err instanceof HttpException) return err;
    if (err instanceof GithubApiError) {
      if (err.status === 401 || err.status === 403 || (stage === 'pre' && err.status === 422)) {
        return new GithubWriteRefusal('github_permission_missing');
      }
      if (err.status === 404 && stage === 'pre') return new GithubWriteRefusal('patch_stale_base');
      try {
        return mapGithubError(err);
      } catch (mapped) {
        return mapped;
      }
    }
    return err instanceof Error ? err : new ConflictException({ code: 'write_failed', message: 'The pull request could not be created.' });
  }
}
