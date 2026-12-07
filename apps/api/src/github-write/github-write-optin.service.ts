import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { WRITE_ACK_VERSION } from '@audit/shared';
import type { GithubWriteStatusDto, WriteOptInRequest, WriteOptInState } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { GithubAppClient } from '../github/github-app.client';
import { isUuid, mapGithubError } from '../github/github-support';
import { mapPermissions } from '../github/github-mappers';
import { isRemediationWriteEnabled } from './github-write.config';
import { insertWriteAudit } from './write-audit';
import { assertFeatureEnabled, GithubWriteRefusal } from './write-guards';

type Level = 'read' | 'write' | 'none';
type OptInEvent = 'requested' | 'activated' | 'revoked';

interface InstallationRow {
  id: string;
  installation_id: string;
  account_login: string;
  account_type: string;
  suspended_at: Date | null;
}

interface LatestEvent {
  event: OptInEvent;
  actor_user_id: string;
  ack_version: string | null;
  created_at: Date;
}

/** Opt-in audit rows are about the installation resource. */
function auditInstallation(
  client: PoolClient,
  p: {
    orgId: string;
    userId: string;
    action: 'github.write_optin_requested' | 'github.write_optin_activated' | 'github.write_optin_revoked';
    resourceId: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  return insertWriteAudit(client, { ...p, resourceType: 'github_installation' });
}

/**
 * Write-access opt-in per org installation.
 *
 * Two independent facts are needed before the platform may write, and BOTH are re-checked on every delivery:
 *  1. an owner opted in (newest row in github_write_optin_events is 'activated'; rows are append-only: who, when, which
 *     acknowledgement text version);
 *  2. GitHub itself currently reports contents:write and pull_requests:write for the installation (live call, never the
 *     cached `permissions` column, so a downgrade on GitHub takes effect immediately).
 * Installing the app does NOT opt in. Other platform code mints read-only tokens with explicit permission maps (live
 * GithubAppClient.browseToken / clone tokens), so a write-capable installation is still only used for read until step 1.
 */
@Injectable()
export class GithubWriteOptInService {
  constructor(
    private readonly db: DbService,
    private readonly app: GithubAppClient,
  ) {}

  private requireOwner(user: AuthUser): void {
    if (user.role !== 'owner') throw new GithubWriteRefusal('forbidden_role');
  }

  private async loadInstallation(client: PoolClient, orgId: string, id: string): Promise<InstallationRow> {
    if (!isUuid(id)) throw new NotFoundException('GitHub connection not found');
    const r = await client.query<InstallationRow>(
      `SELECT id, installation_id::text AS installation_id, account_login, account_type, suspended_at
         FROM github_installations WHERE id = $1 AND org_id = $2`,
      [id, orgId],
    );
    if (!r.rows[0]) throw new NotFoundException('GitHub connection not found');
    return r.rows[0];
  }

  async latestEvent(client: PoolClient, orgId: string, installationRowId: string): Promise<LatestEvent | null> {
    const r = await client.query<LatestEvent>(
      `SELECT event, actor_user_id, ack_version, created_at
         FROM github_write_optin_events
        WHERE org_id = $1 AND installation_row_id = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [orgId, installationRowId],
    );
    return r.rows[0] ?? null;
  }

  /** Live permissions as GitHub reports them right now. Errors become the usual plain 4xx (no GitHub text). */
  async livePermissions(githubInstallationId: string): Promise<{ contents: Level; pullRequests: Level }> {
    try {
      const inst = await this.app.getInstallation(githubInstallationId);
      const p = mapPermissions(inst.permissions as Record<string, unknown>);
      return { contents: p.contents, pullRequests: p.pullRequests };
    } catch (err) {
      return mapGithubError(err);
    }
  }

  private static canWrite(p: { contents: Level; pullRequests: Level }): boolean {
    return p.contents === 'write' && p.pullRequests === 'write';
  }

  /**
   * Gate part 1 (database only, run inside the delivery's tenant transaction): the installation is not suspended and the
   * newest opt-in event is 'activated'. Returns GitHub's installation id for part 2.
   */
  async assertOptedIn(client: PoolClient, orgId: string, installationRowId: string): Promise<{ githubInstallationId: string }> {
    const inst = await this.loadInstallation(client, orgId, installationRowId);
    if (inst.suspended_at) throw new GithubWriteRefusal('installation_suspended');
    const last = await this.latestEvent(client, orgId, installationRowId);
    if (last?.event !== 'activated') throw new GithubWriteRefusal('not_opted_in');
    return { githubInstallationId: inst.installation_id };
  }

  /** Gate part 2 (network, run OUTSIDE any transaction): GitHub reports write on contents and pull requests right now. */
  async assertLiveWrite(githubInstallationId: string): Promise<void> {
    const live = await this.livePermissions(githubInstallationId);
    if (!GithubWriteOptInService.canWrite(live)) throw new GithubWriteRefusal('github_permission_missing');
  }

  /**
   * Link the owner follows on GitHub to review the app's permission request (the installation settings page, which lists
   * pending permission changes). UNVERIFIED: the exact page and whether GitHub shows the request there were written from
   * memory; TODO(pin on first install). The account login is regex-validated (it comes from GitHub, stored by the live module).
   */
  private upgradeUrl(inst: InstallationRow): string | null {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,98}[A-Za-z0-9])?$/.test(inst.account_login) || !/^\d{1,20}$/.test(inst.installation_id)) return null;
    return inst.account_type === 'Organization'
      ? `https://github.com/organizations/${inst.account_login}/settings/installations/${inst.installation_id}`
      : `https://github.com/settings/installations/${inst.installation_id}`;
  }

  /** Reads the state for the Integrations page. Makes the live GitHub call only when the feature is on and an opt-in exists. */
  async status(user: AuthUser, installationRowId: string): Promise<GithubWriteStatusDto> {
    const enabled = isRemediationWriteEnabled();
    const { inst, last } = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => ({
      inst: await this.loadInstallation(client, user.orgId, installationRowId),
      last: await this.latestEvent(client, user.orgId, installationRowId),
    }));

    let state: WriteOptInState;
    let githubPermissions: GithubWriteStatusDto['githubPermissions'] = null;
    if (!enabled) {
      state = 'disabled_by_platform';
    } else if (!last) {
      state = 'not_opted_in';
    } else if (last.event === 'revoked') {
      state = 'revoked';
    } else {
      githubPermissions = await this.livePermissions(inst.installation_id);
      const ok = GithubWriteOptInService.canWrite(githubPermissions);
      state = last.event === 'requested' ? 'requested' : ok ? 'active' : 'permission_missing';
    }
    return {
      installationId: inst.id,
      featureEnabled: enabled,
      state,
      githubPermissions,
      optedInAt: state === 'active' || state === 'permission_missing' ? last!.created_at.toISOString() : null,
      optedInByUserId: state === 'active' || state === 'permission_missing' ? last!.actor_user_id : null,
      ackVersion: last?.ack_version ?? null,
      upgradeUrl: state === 'requested' ? this.upgradeUrl(inst) : null,
    };
  }

  /** Step 1: an owner states they accept the acknowledgement text. Records who/when. Does not grant anything by itself. */
  async request(user: AuthUser, body: WriteOptInRequest): Promise<GithubWriteStatusDto> {
    this.requireOwner(user);
    assertFeatureEnabled();
    if (body.ackVersion !== WRITE_ACK_VERSION) throw new ConflictException({ code: 'ack_outdated', message: 'The acknowledgement text changed. Reload and read it again.' });
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const inst = await this.loadInstallation(client, user.orgId, body.installationId);
      if (inst.suspended_at) throw new GithubWriteRefusal('installation_suspended');
      await client.query(
        `INSERT INTO github_write_optin_events (org_id, installation_row_id, event, actor_user_id, ack_version)
         VALUES ($1, $2, 'requested', $3, $4)`,
        [user.orgId, inst.id, user.userId, WRITE_ACK_VERSION],
      );
      await auditInstallation(client, {
        orgId: user.orgId,
        userId: user.userId,
        action: 'github.write_optin_requested',
        resourceId: inst.id,
        metadata: { ackVersion: WRITE_ACK_VERSION },
      });
    });
    return this.status(user, body.installationId);
  }

  /** Step 2: after accepting the permission request on GitHub, the owner confirms. Only succeeds if GitHub now reports write. */
  async confirm(user: AuthUser, installationRowId: string): Promise<GithubWriteStatusDto> {
    this.requireOwner(user);
    assertFeatureEnabled();
    const { inst, last } = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => ({
      inst: await this.loadInstallation(client, user.orgId, installationRowId),
      last: await this.latestEvent(client, user.orgId, installationRowId),
    }));
    if (inst.suspended_at) throw new GithubWriteRefusal('installation_suspended');
    if (last?.event !== 'requested') throw new GithubWriteRefusal('not_opted_in');
    // Network call outside the DB transaction on purpose (no connection held while waiting on GitHub).
    const live = await this.livePermissions(inst.installation_id);
    if (!GithubWriteOptInService.canWrite(live)) throw new GithubWriteRefusal('github_permission_missing');
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await client.query(
        `INSERT INTO github_write_optin_events (org_id, installation_row_id, event, actor_user_id, ack_version)
         VALUES ($1, $2, 'activated', $3, $4)`,
        [user.orgId, inst.id, user.userId, last.ack_version],
      );
      await auditInstallation(client, { orgId: user.orgId, userId: user.userId, action: 'github.write_optin_activated', resourceId: inst.id });
    });
    return this.status(user, installationRowId);
  }

  /** Owner switches write off. Always allowed (also while the platform flag is off). Does not change GitHub-side permissions. */
  async revoke(user: AuthUser, installationRowId: string): Promise<GithubWriteStatusDto> {
    this.requireOwner(user);
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const inst = await this.loadInstallation(client, user.orgId, installationRowId);
      const last = await this.latestEvent(client, user.orgId, inst.id);
      if (!last || last.event === 'revoked') return; // idempotent
      await client.query(
        `INSERT INTO github_write_optin_events (org_id, installation_row_id, event, actor_user_id) VALUES ($1, $2, 'revoked', $3)`,
        [user.orgId, inst.id, user.userId],
      );
      await auditInstallation(client, { orgId: user.orgId, userId: user.userId, action: 'github.write_optin_revoked', resourceId: inst.id });
    });
    return this.status(user, installationRowId);
  }
}
