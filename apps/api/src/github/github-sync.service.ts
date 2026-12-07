import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { isValidBranchName } from '@audit/shared';
import type { SyncRequest } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { QueueService } from '../queue/queue.service';
import { GithubAppClient } from './github-app.client';
import { GITHUB_SYSTEM_USER_ID, insertGithubAudit, isUuid, mapGithubError } from './github-support';

/** What a project needs to be downloaded: joined from projects, github_repos and github_installations. */
export interface SyncTarget {
  projectId: string;
  installationRowId: string;
  /** GitHub's numeric installation id (bigint arrives from pg as a string). Server-side only. */
  installationId: string;
  githubRepoId: string;
  repoFullName: string;
  repoDefaultBranch: string;
  /** Branch the project tracks (projects.default_branch), if any. */
  trackedBranch: string | null;
  suspended: boolean;
}

export interface SyncResult {
  projectId: string;
  branch: string;
  /** The exact commit that will be downloaded (commit pinning). */
  commitSha: string;
  /** 'up_to_date' = a snapshot for this commit already exists, so nothing was queued. */
  status: 'queued' | 'up_to_date';
}

const TARGET_SQL = `
  SELECT p.id AS project_id, i.id AS installation_row_id, i.installation_id::text AS installation_id,
         r.github_repo_id::text AS github_repo_id, r.full_name, r.default_branch AS repo_default_branch,
         p.default_branch AS tracked_branch, (i.suspended_at IS NOT NULL) AS suspended
    FROM projects p
    JOIN github_repos r         ON r.id = p.github_repo_row_id AND r.org_id = p.org_id
    JOIN github_installations i ON i.id = r.installation_row_id AND i.org_id = r.org_id
   WHERE p.id = $1 AND p.org_id = $2 AND p.source_type = 'github' AND p.archived_at IS NULL`;

interface TargetRow {
  project_id: string;
  installation_row_id: string;
  installation_id: string;
  github_repo_id: string;
  full_name: string;
  repo_default_branch: string;
  tracked_branch: string | null;
  suspended: boolean;
}

const toTarget = (r: TargetRow): SyncTarget => ({
  projectId: r.project_id,
  installationRowId: r.installation_row_id,
  installationId: r.installation_id,
  githubRepoId: r.github_repo_id,
  repoFullName: r.full_name,
  repoDefaultBranch: r.repo_default_branch,
  trackedBranch: r.tracked_branch,
  suspended: r.suspended,
});

/**
 * "Sync" = resolve a branch to ONE commit sha (pinning) and queue the download of exactly that commit.
 * Used by POST /v1/projects/:id/sync (user) and by the push webhook (system).
 */
@Injectable()
export class GithubSyncService {
  constructor(
    private readonly db: DbService,
    private readonly queue: QueueService,
    private readonly app: GithubAppClient,
  ) {}

  /** Loads the sync target inside an existing tenant transaction. A foreign or non-GitHub project yields null. */
  async loadTarget(client: PoolClient, orgId: string, projectId: string): Promise<SyncTarget | null> {
    const res = await client.query<TargetRow>(TARGET_SQL, [projectId, orgId]);
    return res.rows[0] ? toTarget(res.rows[0]) : null;
  }

  /** POST /v1/projects/:id/sync */
  async syncForUser(user: AuthUser, projectId: string, body: SyncRequest): Promise<SyncResult> {
    if (!isUuid(projectId)) throw new NotFoundException('Project not found');
    const target = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (c) =>
      this.loadTarget(c, user.orgId, projectId),
    );
    // A project of another org is invisible under RLS, so it is indistinguishable from a missing one.
    if (!target) throw new NotFoundException('GitHub project not found');
    if (target.suspended) {
      throw new ConflictException({ code: 'github_suspended', message: 'The GitHub app is suspended for this account.' });
    }

    const branch = body.branch ?? target.trackedBranch ?? target.repoDefaultBranch;
    if (!isValidBranchName(branch)) throw new ConflictException('The tracked branch name is not valid. Pick a branch again.');

    let sha: string;
    try {
      const { token } = await this.app.browseToken(target.installationId);
      sha = body.commitSha
        ? // Confirms the commit exists for this repository; the caller chose the sha, so it is pinned as given.
          await this.app.getCommitSha(token, target.repoFullName, body.commitSha)
        : await this.app.resolveBranchSha(token, target.repoFullName, branch);
    } catch (err) {
      return mapGithubError(err);
    }
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new ConflictException('GitHub returned an unexpected commit id.');

    // Remember the branch the user chose so later syncs and auto-sync follow it.
    if (body.branch && body.branch !== target.trackedBranch) {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (c) =>
        c.query('UPDATE projects SET default_branch = $3, updated_at = now() WHERE id = $1 AND org_id = $2', [
          projectId,
          user.orgId,
          body.branch,
        ]),
      );
    }

    const status = await this.enqueueResolved(user.orgId, user.userId, target, sha, 'manual');
    return { projectId, branch, commitSha: sha, status };
  }

  /**
   * Queues the download of an already-resolved commit. userId null = system (push webhook).
   * Skips (status 'up_to_date') when a live snapshot for this project+commit already exists.
   */
  async enqueueResolved(
    orgId: string,
    userId: string | null,
    target: SyncTarget,
    commitSha: string,
    trigger: 'manual' | 'push',
  ): Promise<'queued' | 'up_to_date'> {
    const exists = await this.db.withTenant({ orgId, userId: userId ?? GITHUB_SYSTEM_USER_ID }, async (client) => {
      const res = await client.query(
        `SELECT 1 FROM snapshots
          WHERE org_id = $1 AND project_id = $2 AND commit_sha = $3 AND object_deleted_at IS NULL LIMIT 1`,
        [orgId, target.projectId, commitSha],
      );
      if (res.rows.length > 0) return true;
      await insertGithubAudit(client, {
        orgId,
        userId,
        action: 'github.sync_requested',
        resourceType: 'project',
        resourceId: target.projectId,
        // A commit id and a branch trigger are not secrets.
        metadata: { trigger, commitSha },
      });
      return false;
    });
    if (exists) return 'up_to_date';

    // After the audit row is committed. The job carries ids and a short-lived scope-'github' worker token only;
    // the clone token is fetched by the worker from the API right before it clones.
    await this.queue.enqueueGithubIngest({
      projectId: target.projectId,
      orgId,
      installationId: target.installationRowId,
      repoFullName: target.repoFullName,
      commitSha,
      // Secret scanning of git history needs the history bundle.
      wantHistory: true,
    });
    return 'queued';
  }
}
