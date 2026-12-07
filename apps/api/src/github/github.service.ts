import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { firstLineOfMessage, isValidBranchName, isValidRepoFullName } from '@audit/shared';
import type {
  GithubBranchDto,
  GithubCommitDto,
  GithubInstallationDto,
  GithubRepoDto,
  ProjectDto,
  ProjectFromGithubRequest,
  SyncRequest,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { GithubApiError, GithubAppClient } from './github-app.client';
import type { GithubInstallation } from './github-app.client';
import { mapPermissions, toInstallationDto, iso } from './github-mappers';
import type { InstallationRow } from './github-mappers';
import { GithubSyncService } from './github-sync.service';
import type { SyncResult } from './github-sync.service';
import { getGithubConfig } from './github.config';
import { insertGithubAudit, isUuid, mapGithubError } from './github-support';
import { InvalidStateError, StateService } from './state.service';

/** Reasons the install callback can fail. The controller turns these into a fixed ?github=error&reason=<code>. */
export type CallbackFailure =
  | 'forbidden'
  | 'invalid_state'
  | 'invalid_installation'
  | 'not_found'
  | 'conflict'
  | 'proof_required'
  | 'proof_failed'
  | 'github_error';

export class GithubCallbackError extends Error {
  constructor(readonly code: CallbackFailure) {
    super(`GitHub callback failed: ${code}`);
    this.name = 'GithubCallbackError';
  }
}

interface LinkedInstallation {
  id: string;
  /** GitHub's numeric installation id; stays server-side. */
  installationId: string;
  suspended: boolean;
}

interface RepoRow {
  id: string; // our github_repos row id
  github_repo_id: string;
  full_name: string;
  default_branch: string;
  private: boolean;
}

const MAX_PROJECT_NAME = 80;

@Injectable()
export class GithubService {
  constructor(
    private readonly db: DbService,
    private readonly app: GithubAppClient,
    private readonly state: StateService,
    private readonly sync: GithubSyncService,
  ) {}

  private assertOwner(user: AuthUser): void {
    if (user.role !== 'owner') throw new ForbiddenException('Only an owner can connect or disconnect GitHub');
  }

  // ------------------------------------------------------------------ install flow

  /** GET /v1/github/install-url. Owner only: installing the app grants repository access to the whole org. */
  installUrl(user: AuthUser): { url: string } {
    this.assertOwner(user);
    const cfg = getGithubConfig();
    const state = this.state.sign({ userId: user.userId, orgId: user.orgId });
    // github.com host is fixed (GitHub Enterprise Server is not supported). The slug was validated by getGithubConfig.
    return { url: `https://github.com/apps/${cfg.appSlug}/installations/new?state=${encodeURIComponent(state)}` };
  }

  /**
   * GET /v1/github/callback: links the installation to the session's org, but ONLY after proving that the GitHub
   * user who completed the install controls that installation (D-2026-27, OAuth-on-install):
   *  1. the signed state is bound to this session's user + org and is SINGLE-USE (nonce recorded in
   *     github_install_state_nonces, migration 0035; a replay is 'invalid_state');
   *  2. the OAuth `code` GitHub appends to the setup redirect is exchanged for a user token (missing code is
   *     'proof_required'; a rejected code or an installation that GitHub's GET /user/installations does not list
   *     for that user is 'proof_failed');
   *  3. the installation exists and is not already linked by another org ('conflict'; the global unique index of
   *     migration 0020 still decides races);
   *  4. the link and the evidence row (github user id + login, verified_at) are written in one transaction.
   * The user token is used for two reads and then dropped; it is never stored or logged.
   */
  async linkInstallation(user: AuthUser, installationIdRaw: unknown, stateRaw: unknown, codeRaw?: unknown): Promise<void> {
    if (user.role !== 'owner') throw new GithubCallbackError('forbidden');
    let nonce: string;
    try {
      nonce = this.state.verify(typeof stateRaw === 'string' ? stateRaw : '', { userId: user.userId, orgId: user.orgId }).nonce;
    } catch (err) {
      if (err instanceof InvalidStateError) throw new GithubCallbackError('invalid_state');
      throw err;
    }
    if (typeof installationIdRaw !== 'string' || !/^\d{1,15}$/.test(installationIdRaw)) {
      throw new GithubCallbackError('invalid_installation');
    }
    if (typeof codeRaw !== 'string' || codeRaw.length === 0 || codeRaw.length > 256) {
      throw new GithubCallbackError('proof_required');
    }

    // Single use: the first request to present this state wins; a replay (even by the same user) is refused.
    const fresh = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const r = await client.query(
        `INSERT INTO github_install_state_nonces (nonce, org_id, user_id) VALUES ($1, $2, $3)
         ON CONFLICT (nonce) DO NOTHING RETURNING nonce`,
        [nonce, user.orgId, user.userId],
      );
      return r.rows.length > 0;
    });
    if (!fresh) throw new GithubCallbackError('invalid_state');

    // Ownership proof. Any failure here leaves nothing linked.
    let githubUser: { id: number; login: string };
    try {
      const { accessToken } = await this.app.exchangeOAuthCode(codeRaw);
      githubUser = await this.app.getAuthenticatedUser(accessToken);
      if (!(await this.app.userCanAccessInstallation(accessToken, installationIdRaw))) {
        throw new GithubCallbackError('proof_failed');
      }
    } catch (err) {
      if (err instanceof GithubCallbackError) throw err;
      // 4xx from GitHub (bad/expired code, revoked token, no access) is a failed proof; 5xx/network is transient.
      if (err instanceof GithubApiError) throw new GithubCallbackError(err.status >= 500 || err.status === 0 ? 'github_error' : 'proof_failed');
      throw err;
    }

    let inst;
    try {
      inst = await this.app.getInstallation(installationIdRaw);
    } catch (err) {
      if (err instanceof GithubApiError) throw new GithubCallbackError(err.status === 404 ? 'not_found' : 'github_error');
      throw err;
    }
    if (!inst.account) throw new GithubCallbackError('github_error');

    // Cross-tenant READ-ONLY lookup (SECURITY DEFINER, ids only): is this installation linked by another org?
    const others = await this.db.withoutTenant((c) =>
      c.query<{ org_id: string }>('SELECT org_id FROM github_webhook_find_org($1::bigint)', [installationIdRaw]),
    );
    if (others.rows.some((r) => r.org_id !== user.orgId)) throw new GithubCallbackError('conflict');

    const permissions = {
      contents: mapPermissions(inst.permissions).contents,
      metadata: mapPermissions(inst.permissions).metadata,
      pull_requests: mapPermissions(inst.permissions).pullRequests,
    };
    // The lookup above is only a fast path with a clear answer. The GLOBAL unique index on installation_id
    // (migration 0020) is the guarantee: two orgs racing to link the same installation cannot both win, and the
    // loser gets the same 'conflict' (23505 on that index; the same-org re-link is absorbed by ON CONFLICT below).
    try {
      await this.insertInstallation(user, installationIdRaw, inst, permissions, { githubUserId: githubUser.id, githubLogin: githubUser.login, nonce });
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code === '23505') throw new GithubCallbackError('conflict');
      throw err;
    }
  }

  private async insertInstallation(
    user: AuthUser,
    installationIdRaw: string,
    inst: GithubInstallation,
    permissions: { contents: string; metadata: string; pull_requests: string },
    proof: { githubUserId: number; githubLogin: string; nonce: string },
  ): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{ id: string }>(
        `INSERT INTO github_installations
           (org_id, installation_id, account_login, account_type, repository_selection, permissions, suspended_at)
         VALUES ($1, $2::bigint, $3, $4, $5, $6::jsonb, $7::timestamptz)
         ON CONFLICT (org_id, installation_id) DO UPDATE
           SET account_login = EXCLUDED.account_login, account_type = EXCLUDED.account_type,
               repository_selection = EXCLUDED.repository_selection, permissions = EXCLUDED.permissions,
               suspended_at = EXCLUDED.suspended_at
         RETURNING id`,
        [
          user.orgId,
          installationIdRaw,
          inst.account!.login,
          inst.account!.type === 'Organization' ? 'Organization' : 'User',
          inst.repository_selection,
          JSON.stringify(permissions),
          inst.suspended_at ?? null,
        ],
      );
      // Append-only evidence (no UPDATE/DELETE grant): who proved control of this installation, and when.
      await client.query(
        `INSERT INTO github_installation_proofs
           (org_id, installation_id, installation_row_id, linked_by_user_id, github_user_id, github_login, state_nonce)
         VALUES ($1, $2::bigint, $3, $4, $5::bigint, $6, $7)`,
        [user.orgId, installationIdRaw, res.rows[0]!.id, user.userId, String(proof.githubUserId), proof.githubLogin, proof.nonce],
      );
      await insertGithubAudit(client, {
        orgId: user.orgId,
        userId: user.userId,
        action: 'github.installation_linked',
        resourceType: 'github_installation',
        resourceId: res.rows[0]!.id,
        metadata: { installationId: Number(installationIdRaw), contents: permissions.contents, githubUserId: proof.githubUserId },
      });
    });
  }

  // ------------------------------------------------------------ installations

  async listInstallations(user: AuthUser): Promise<{ installations: GithubInstallationDto[] }> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<InstallationRow>(
        `SELECT id, account_login, account_type, repository_selection, permissions, created_at
           FROM github_installations WHERE org_id = $1 ORDER BY created_at ASC LIMIT 50`,
        [user.orgId],
      );
      return res.rows;
    });
    return { installations: rows.map(toInstallationDto) };
  }

  /**
   * DELETE /v1/github/installations/:id. Owner only. Unlinks LOCALLY: the app stays installed on GitHub (the user
   * removes it there). Projects keep their snapshots but lose the repository link and auto-sync.
   */
  async unlinkInstallation(user: AuthUser, id: string): Promise<void> {
    this.assertOwner(user);
    if (!isUuid(id)) throw new NotFoundException('Installation not found');
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // Auto-sync off first: the FK sets github_repo_row_id to NULL on delete, and a project that cannot sync
      // must not keep claiming that it does.
      await client.query(
        `UPDATE projects SET auto_sync = false, updated_at = now()
          WHERE org_id = $1 AND auto_sync = true
            AND github_repo_row_id IN (SELECT id FROM github_repos WHERE org_id = $1 AND installation_row_id = $2)`,
        [user.orgId, id],
      );
      const del = await client.query<{ installation_id: string }>(
        'DELETE FROM github_installations WHERE id = $1 AND org_id = $2 RETURNING installation_id::text AS installation_id',
        [id, user.orgId],
      );
      // 404 for a missing row AND for another org's row (RLS hides it): no existence leak.
      if (del.rows.length === 0) throw new NotFoundException('Installation not found');
      await insertGithubAudit(client, {
        orgId: user.orgId,
        userId: user.userId,
        action: 'github.installation_unlinked',
        resourceType: 'github_installation',
        resourceId: id,
        metadata: { installationId: Number(del.rows[0]!.installation_id) },
      });
    });
  }

  // ------------------------------------------------------ repos / branches / commits

  private async loadInstallation(user: AuthUser, installationId: unknown): Promise<LinkedInstallation> {
    if (!isUuid(installationId)) throw new NotFoundException('Installation not found');
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{ id: string; installation_id: string; suspended: boolean }>(
        `SELECT id, installation_id::text AS installation_id, (suspended_at IS NOT NULL) AS suspended
           FROM github_installations WHERE id = $1 AND org_id = $2`,
        [installationId, user.orgId],
      );
      return res.rows[0];
    });
    // Another org's installation is invisible under RLS, so this is the same 404 as a missing one.
    if (!row) throw new NotFoundException('Installation not found');
    if (row.suspended) {
      throw new ConflictException({ code: 'github_suspended', message: 'The GitHub app is suspended for this account.' });
    }
    return { id: row.id, installationId: row.installation_id, suspended: row.suspended };
  }

  /** Fetches the installation's repositories from GitHub and refreshes the local cache (github_repos). */
  private async fetchAndCacheRepos(user: AuthUser, inst: LinkedInstallation): Promise<{ repos: RepoRowLite[]; truncated: boolean }> {
    let listed;
    try {
      const { token } = await this.app.browseToken(inst.installationId);
      listed = await this.app.listRepos(token);
    } catch (err) {
      return mapGithubError(err);
    }
    // Drop entries whose names would not pass our own filter (they could never be cloned safely anyway).
    const repos = listed.repos.filter((r) => isValidRepoFullName(r.full_name) && isValidBranchName(r.default_branch));
    if (repos.length > 0) {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
        client.query(
          `INSERT INTO github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private)
           SELECT $1::uuid, $2::uuid, t.id, t.full_name, t.default_branch, t.priv
             FROM unnest($3::bigint[], $4::text[], $5::text[], $6::boolean[]) AS t(id, full_name, default_branch, priv)
           ON CONFLICT (org_id, github_repo_id) DO UPDATE
             SET installation_row_id = EXCLUDED.installation_row_id, full_name = EXCLUDED.full_name,
                 default_branch = EXCLUDED.default_branch, private = EXCLUDED.private`,
          [
            user.orgId,
            inst.id,
            repos.map((r) => String(r.id)),
            repos.map((r) => r.full_name),
            repos.map((r) => r.default_branch),
            repos.map((r) => r.private),
          ],
        ),
      );
    }
    return {
      repos: repos.map((r) => ({
        github_repo_id: String(r.id),
        full_name: r.full_name,
        default_branch: r.default_branch,
        private: r.private,
      })),
      truncated: listed.truncated,
    };
  }

  async listRepos(user: AuthUser, installationId: unknown): Promise<{ repos: GithubRepoDto[]; truncated: boolean }> {
    const inst = await this.loadInstallation(user, installationId);
    const { repos, truncated } = await this.fetchAndCacheRepos(user, inst);
    return {
      repos: repos.map((r) => ({
        id: r.github_repo_id,
        fullName: r.full_name,
        defaultBranch: r.default_branch,
        private: r.private,
        installationId: inst.id,
      })),
      truncated,
    };
  }

  /**
   * Finds a repository in the local cache for THIS installation of THIS org. If it is not cached yet the cache is
   * refreshed once from GitHub (so a repo picked straight after install works). The repo id must belong to the
   * installation, so one org cannot reach a repo through another installation.
   */
  private async resolveRepo(user: AuthUser, installationId: unknown, repoId: unknown): Promise<{ inst: LinkedInstallation; repo: RepoRow }> {
    if (typeof repoId !== 'string' || !/^\d{1,20}$/.test(repoId)) throw new NotFoundException('Repository not found');
    const inst = await this.loadInstallation(user, installationId);
    const find = (): Promise<RepoRow | undefined> =>
      this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        const res = await client.query<RepoRow>(
          `SELECT id, github_repo_id::text AS github_repo_id, full_name, default_branch, private
             FROM github_repos
            WHERE org_id = $1 AND installation_row_id = $2 AND github_repo_id = $3::bigint`,
          [user.orgId, inst.id, repoId],
        );
        return res.rows[0];
      });
    let repo = await find();
    if (!repo) {
      await this.fetchAndCacheRepos(user, inst);
      repo = await find();
    }
    if (!repo) throw new NotFoundException('Repository not found');
    return { inst, repo };
  }

  async listBranches(user: AuthUser, installationId: unknown, repoId: unknown): Promise<{ branches: GithubBranchDto[]; truncated: boolean }> {
    const { inst, repo } = await this.resolveRepo(user, installationId, repoId);
    let listed;
    try {
      const { token } = await this.app.browseToken(inst.installationId);
      listed = await this.app.listBranches(token, repo.full_name);
    } catch (err) {
      return mapGithubError(err);
    }
    const branches = listed.branches
      .filter((b) => isValidBranchName(b.name) && /^[0-9a-f]{40}$/.test(b.sha))
      // Default branch first, then alphabetical: stable for the picker.
      .sort((a, b) => Number(b.name === repo.default_branch) - Number(a.name === repo.default_branch) || a.name.localeCompare(b.name));
    return { branches, truncated: listed.truncated };
  }

  async listCommits(user: AuthUser, installationId: unknown, repoId: unknown, branch: unknown): Promise<{ commits: GithubCommitDto[] }> {
    if (typeof branch !== 'string' || !isValidBranchName(branch)) throw new NotFoundException('Branch not found');
    const { inst, repo } = await this.resolveRepo(user, installationId, repoId);
    let raw;
    try {
      const { token } = await this.app.browseToken(inst.installationId);
      raw = await this.app.listCommits(token, repo.full_name, branch);
    } catch (err) {
      return mapGithubError(err);
    }
    return {
      commits: raw
        .filter((c) => /^[0-9a-f]{40}$/.test(c.sha))
        .map((c) => ({
          sha: c.sha,
          message: firstLineOfMessage(c.commit.message), // first line only, max 200: free text, render as text
          authoredAt: c.commit.author?.date ?? c.commit.committer?.date ?? '',
        })),
    };
  }

  // ------------------------------------------------------------------ projects

  /** POST /v1/projects/from-github */
  async createProjectFromGithub(user: AuthUser, body: ProjectFromGithubRequest): Promise<ProjectDto> {
    const { inst, repo } = await this.resolveRepo(user, body.installationId, body.repoId);
    // The branch must exist now (this is also what validates the name against GitHub).
    try {
      const { token } = await this.app.browseToken(inst.installationId);
      await this.app.resolveBranchSha(token, repo.full_name, body.branch);
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) throw new NotFoundException('Branch not found');
      return mapGithubError(err);
    }

    // owner/name is already unique per GitHub and fits the 2-80 character project rule after truncation.
    const name = repo.full_name.slice(0, MAX_PROJECT_NAME);
    try {
      return await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        const ins = await client.query<{ id: string; created_at: Date | string }>(
          `INSERT INTO projects (org_id, name, source_type, created_by, github_repo_row_id, default_branch)
           VALUES ($1, $2, 'github', $3, $4, $5) RETURNING id, created_at`,
          [user.orgId, name, user.userId, repo.id, body.branch],
        );
        const row = ins.rows[0]!;
        await insertGithubAudit(client, {
          orgId: user.orgId,
          userId: user.userId,
          action: 'project.created',
          resourceType: 'project',
          resourceId: row.id,
          metadata: { source: 'github', githubRepoId: Number(repo.github_repo_id) },
        });
        return {
          id: row.id,
          name,
          description: null,
          sourceType: 'github' as const,
          createdAt: iso(row.created_at),
          latestUpload: null,
          snapshot: null,
        };
      });
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException({
          code: 'project_name_taken',
          message: 'A project with this name already exists. Open it and use Sync instead.',
        });
      }
      throw err;
    }
  }

  /** POST /v1/projects/:id/sync */
  syncProject(user: AuthUser, projectId: string, body: SyncRequest): Promise<SyncResult> {
    return this.sync.syncForUser(user, projectId, body);
  }

  /** PATCH /v1/projects/:id/auto-sync (proposed by the web part; the contract creates the column but no route). */
  async setAutoSync(user: AuthUser, projectId: string, enabled: boolean): Promise<{ projectId: string; autoSync: boolean }> {
    if (!isUuid(projectId)) throw new NotFoundException('Project not found');
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client: PoolClient) => {
      const res = await client.query(
        `UPDATE projects SET auto_sync = $3, updated_at = now()
          WHERE id = $1 AND org_id = $2 AND source_type = 'github' AND github_repo_row_id IS NOT NULL
            AND archived_at IS NULL
        RETURNING id`,
        [projectId, user.orgId, enabled],
      );
      if (res.rows.length === 0) throw new NotFoundException('GitHub project not found');
      await insertGithubAudit(client, {
        orgId: user.orgId,
        userId: user.userId,
        action: 'project.auto_sync_changed',
        resourceType: 'project',
        resourceId: projectId,
        metadata: { enabled },
      });
    });
    return { projectId, autoSync: enabled };
  }
}

interface RepoRowLite {
  github_repo_id: string;
  full_name: string;
  default_branch: string;
  private: boolean;
}
