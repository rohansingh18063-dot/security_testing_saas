import { BadRequestException, Injectable, InternalServerErrorException, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { isValidBranchName } from '@audit/shared';
import { DbService } from '../db/db.service';
import { GithubSyncService } from './github-sync.service';
import { GITHUB_SYSTEM_USER_ID, insertGithubAudit } from './github-support';
import { mapPermissions } from './github-mappers';
import { getWebhookSecret } from './github.config';
import { GithubWriteWebhookService } from '../github-write/github-write-webhook.service';

/**
 * Verifies GitHub's x-hub-signature-256 header ("sha256=<hex>", HMAC-SHA256 of the RAW request body keyed with the
 * webhook secret). Constant-time compare over equal-length buffers. Returns false (never throws) for a missing or
 * malformed header so every failure looks the same to the caller. Pure, exported for tests.
 */
export function verifyGithubSignature(secret: string, rawBody: Buffer, header: string | undefined): boolean {
  if (typeof header !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(header)) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex'); // 32 bytes after the regex above
  const want = createHmac('sha256', secret).update(rawBody).digest();
  return given.length === want.length && timingSafeEqual(given, want);
}

const MAX_PUSH_TARGETS = 50;
const SHA_RE = /^[0-9a-f]{40}$/;

const PushSchema = z.object({
  ref: z.string().max(300),
  after: z.string(),
  deleted: z.boolean().optional(),
  repository: z.object({ id: z.number().int().positive() }),
  installation: z.object({ id: z.number().int().positive() }).optional(),
});

const InstallationEventSchema = z.object({
  action: z.string().max(64),
  installation: z.object({
    id: z.number().int().positive(),
    repository_selection: z.enum(['all', 'selected']).optional(),
    permissions: z.record(z.unknown()).optional(),
  }),
});

export type WebhookOutcome = { status: 'processed' | 'ignored' | 'duplicate' | 'pong'; detail?: string };

@Injectable()
export class GithubWebhookService {
  private readonly logger = new Logger(GithubWebhookService.name);

  constructor(
    private readonly db: DbService,
    private readonly sync: GithubSyncService,
    // Phase 4c: pull_request events for our own audit/fix branches. Optional so the Phase 2 specs (two-argument constructor) stay valid.
    @Optional() private readonly write?: GithubWriteWebhookService,
  ) {}

  /**
   * Order matters:
   *  1. HMAC over the raw bytes, before anything is parsed or any state is touched (401 on failure, no detail);
   *  2. header sanity, then JSON parse;
   *  3. delivery dedupe through github_webhook_seen (SECURITY DEFINER; the table has no direct access);
   *  4. dispatch by event.
   * KNOWN LIMIT: the delivery id is recorded BEFORE processing, so if processing throws, a manual redelivery from
   * the GitHub UI (same delivery id) is treated as a duplicate. Handlers are idempotent and a user can press Sync.
   */
  async handle(rawBody: unknown, headers: { signature?: string; delivery?: string; event?: string }): Promise<WebhookOutcome> {
    if (!Buffer.isBuffer(rawBody)) {
      // The integrator forgot express.raw for this route (see integration notes). Fail closed, never trust a parsed body.
      throw new InternalServerErrorException('Webhook raw body is not configured');
    }
    if (!verifyGithubSignature(getWebhookSecret(), rawBody, headers.signature)) {
      throw new UnauthorizedException('Invalid signature');
    }
    const delivery = headers.delivery ?? '';
    const event = headers.event ?? '';
    if (!/^[A-Za-z0-9-]{1,128}$/.test(delivery) || !/^[a-z_]{1,64}$/.test(event)) {
      throw new BadRequestException('Missing or malformed GitHub headers');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Body is not JSON');
    }

    const fresh = await this.db.withoutTenant(async (c) => {
      const res = await c.query<{ fresh: boolean }>('SELECT github_webhook_seen($1) AS fresh', [delivery]);
      return res.rows[0]?.fresh === true;
    });
    if (!fresh) return { status: 'duplicate' };

    switch (event) {
      case 'ping':
        return { status: 'pong' };
      case 'push':
        return this.onPush(payload, delivery);
      case 'installation':
        return this.onInstallation(payload, delivery);
      case 'pull_request':
        return this.write ? this.write.handlePullRequest(payload, delivery) : { status: 'ignored', detail: 'write scope not installed' };
      default:
        return { status: 'ignored', detail: 'event not handled' };
    }
  }

  /** Cross-tenant, read-only: every org that linked this installation (ids only). */
  private findOrgs(installationId: number): Promise<{ org_id: string; installation_row_id: string }[]> {
    return this.db.withoutTenant(async (c) => {
      const res = await c.query<{ org_id: string; installation_row_id: string }>(
        'SELECT org_id, installation_row_id FROM github_webhook_find_org($1::bigint)',
        [installationId],
      );
      return res.rows;
    });
  }

  private async onPush(payload: unknown, delivery: string): Promise<WebhookOutcome> {
    const parsed = PushSchema.safeParse(payload);
    if (!parsed.success) return { status: 'ignored', detail: 'unexpected push payload' };
    const push = parsed.data;
    const m = /^refs\/heads\/(.+)$/.exec(push.ref);
    const branch = m?.[1];
    // Tags, branch deletions (after = 000...0) and odd branch names are ignored.
    if (!branch || !isValidBranchName(branch) || push.deleted === true || !SHA_RE.test(push.after) || /^0+$/.test(push.after)) {
      return { status: 'ignored', detail: 'not a branch update' };
    }
    if (!push.installation) return { status: 'ignored', detail: 'no installation' };

    const orgs = await this.findOrgs(push.installation.id);
    if (orgs.length === 0) return { status: 'ignored', detail: 'unknown installation' };

    let queued = 0;
    for (const org of orgs) {
      const targets = await this.db.withTenant({ orgId: org.org_id, userId: GITHUB_SYSTEM_USER_ID }, async (client) => {
        // Auto-sync only: projects that did not opt in are never touched by a push.
        const ids = await client.query<{ id: string }>(
          `SELECT p.id
             FROM projects p
             JOIN github_repos r         ON r.id = p.github_repo_row_id AND r.org_id = p.org_id
             JOIN github_installations i ON i.id = r.installation_row_id AND i.org_id = r.org_id
            WHERE p.org_id = $1 AND p.source_type = 'github' AND p.auto_sync = true AND p.archived_at IS NULL
              AND i.id = $2 AND i.suspended_at IS NULL
              AND r.github_repo_id = $3::bigint
              AND coalesce(p.default_branch, r.default_branch) = $4
            LIMIT ${MAX_PUSH_TARGETS}`,
          [org.org_id, org.installation_row_id, push.repository.id, branch],
        );
        const out = [];
        for (const row of ids.rows) {
          const t = await this.sync.loadTarget(client, org.org_id, row.id);
          if (t) out.push(t);
        }
        return out;
      });
      for (const target of targets) {
        try {
          // The pushed commit sha comes from the signed payload, so no extra GitHub call is needed to pin it.
          const status = await this.sync.enqueueResolved(org.org_id, null, target, push.after, 'push');
          if (status === 'queued') queued++;
        } catch (err) {
          // Message only (it never contains a token); one failing project must not block the others.
          this.logger.warn(`push ${delivery}: could not queue project ${target.projectId}: ${(err as Error).message}`);
        }
      }
    }
    return { status: 'processed', detail: `queued ${queued}` };
  }

  private async onInstallation(payload: unknown, delivery: string): Promise<WebhookOutcome> {
    const parsed = InstallationEventSchema.safeParse(payload);
    if (!parsed.success) return { status: 'ignored', detail: 'unexpected installation payload' };
    const { action, installation } = parsed.data;
    if (!['deleted', 'suspend', 'unsuspend', 'new_permissions_accepted'].includes(action)) {
      return { status: 'ignored', detail: 'action not handled' };
    }
    const orgs = await this.findOrgs(installation.id);
    if (orgs.length === 0) return { status: 'ignored', detail: 'unknown installation' };

    for (const org of orgs) {
      await this.db.withTenant({ orgId: org.org_id, userId: GITHUB_SYSTEM_USER_ID }, async (client) => {
        const rowId = org.installation_row_id;
        if (action === 'deleted') {
          // Same effect as the owner's "unlink": auto-sync off, rows removed (repos cascade, project link set NULL).
          await client.query(
            `UPDATE projects SET auto_sync = false, updated_at = now()
              WHERE org_id = $1 AND auto_sync = true
                AND github_repo_row_id IN (SELECT id FROM github_repos WHERE org_id = $1 AND installation_row_id = $2)`,
            [org.org_id, rowId],
          );
          await client.query('DELETE FROM github_installations WHERE id = $1 AND org_id = $2', [rowId, org.org_id]);
          await insertGithubAudit(client, {
            orgId: org.org_id,
            userId: null,
            action: 'github.installation_unlinked',
            resourceType: 'github_installation',
            resourceId: rowId,
            metadata: { installationId: installation.id, reason: 'uninstalled_on_github' },
          });
        } else if (action === 'suspend' || action === 'unsuspend') {
          await client.query(
            `UPDATE github_installations SET suspended_at = ${action === 'suspend' ? 'now()' : 'NULL'}
              WHERE id = $1 AND org_id = $2`,
            [rowId, org.org_id],
          );
          await insertGithubAudit(client, {
            orgId: org.org_id,
            userId: null,
            action: action === 'suspend' ? 'github.installation_suspended' : 'github.installation_unsuspended',
            resourceType: 'github_installation',
            resourceId: rowId,
            metadata: { installationId: installation.id },
          });
        } else {
          // new_permissions_accepted: keep the displayed permission level truthful.
          const p = mapPermissions(installation.permissions);
          await client.query(
            `UPDATE github_installations
                SET permissions = $3::jsonb,
                    repository_selection = coalesce($4, repository_selection)
              WHERE id = $1 AND org_id = $2`,
            [
              rowId,
              org.org_id,
              JSON.stringify({ contents: p.contents, metadata: p.metadata, pull_requests: p.pullRequests }),
              installation.repository_selection ?? null,
            ],
          );
        }
      });
    }
    this.logger.log(`installation event ${action} handled (delivery ${delivery})`);
    return { status: 'processed' };
  }
}
