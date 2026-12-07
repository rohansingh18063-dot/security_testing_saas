import { ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { GithubApiError } from './github-app.client';

/**
 * Small shared helpers for the GitHub module: error mapping, audit rows, id checks.
 */

/** Worker/webhook actions have no user; RLS only needs a UUID-shaped user id (same as IngestService). */
export const GITHUB_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/**
 * Turns an upstream GitHub failure into a stable 4xx the web can show in plain language.
 * 5xx is deliberately avoided: the global exception filter replaces every 5xx body with a generic
 * "Internal error", which would hide the useful "reconnect GitHub" hint.
 * Never forwards GitHub's message (it may echo repository names or request details).
 */
export function mapGithubError(err: unknown): never {
  if (err instanceof HttpException) throw err;
  if (err instanceof GithubApiError) {
    if (err.status === 404) throw new NotFoundException('GitHub could not find that item. It may have been removed or access was revoked.');
    if (err.status === 401 || err.status === 403 || err.status === 422) {
      throw new ConflictException({
        code: 'github_access_denied',
        message: 'GitHub refused the request. Reconnect the GitHub app and check that it can read this repository.',
      });
    }
    if (err.status === 429) {
      throw new HttpException(
        { code: 'github_rate_limited', message: 'GitHub is limiting requests right now. Try again in a minute.' },
        429,
      );
    }
    throw new ConflictException({
      code: 'github_unavailable',
      message: 'GitHub could not be reached just now. Try again in a minute.',
    });
  }
  throw err;
}

export type GithubAuditAction =
  | 'github.installation_linked'
  | 'github.installation_unlinked'
  | 'github.installation_suspended'
  | 'github.installation_unsuspended'
  | 'github.sync_requested'
  | 'github.clone_token_issued'
  | 'github.snapshot_created'
  | 'github.ingest_rejected'
  | 'github.ingest_failed'
  | 'project.created'
  | 'project.auto_sync_changed';

/**
 * Append-only audit row. Metadata carries ids, counts and codes only: never tokens, file names or other
 * user-controlled text. userId null = system actor (webhook / worker). Must run on a withTenant client.
 */
export async function insertGithubAudit(
  client: PoolClient,
  p: {
    orgId: string;
    userId: string | null;
    action: GithubAuditAction;
    resourceType: 'github_installation' | 'project';
    resourceId: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [p.orgId, p.userId, p.userId ? 'user' : 'system', p.action, p.resourceType, p.resourceId, JSON.stringify(p.metadata ?? {})],
  );
}
