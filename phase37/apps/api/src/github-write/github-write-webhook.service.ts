import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { isAuditFixBranchName } from '@audit/shared';
import type { PrStatus } from '@audit/shared';
import { DbService } from '../db/db.service';
import { GITHUB_SYSTEM_USER_ID } from '../github/github-support';
import { REMEDIATION_STATE_SINK } from './approved-patch.port';
import type { PrOutcome, RemediationStateSink } from './approved-patch.port';
import { insertWriteAudit } from './write-audit';

/**
 * Handles GitHub `pull_request` webhook events for PRs this platform opened.
 *
 * It is NOT a webhook endpoint. The live GithubWebhookService owns POST /v1/webhooks/github: it verifies the HMAC over the
 * raw body, parses JSON and dedupes the delivery id, and then (after the one-line integration edit described in
 * integration/4c-github-write.md) hands the parsed payload here. So this class never sees an unauthenticated request and
 * must not be wired to a route of its own.
 *
 * What a PR event may change: ONLY remediation_pr_status_history / remediation_prs.current_status (append-only history) and,
 * through the RemediationStateSink, 4b's remediation state. It never touches a finding. A merged PR means "the team merged
 * a change"; the finding stays as it is until a re-scan by the deterministic engine no longer reports it.
 */

const PullRequestEventSchema = z.object({
  action: z.string().max(64),
  repository: z.object({ id: z.number().int().positive() }),
  installation: z.object({ id: z.number().int().positive() }).optional(),
  pull_request: z.object({
    number: z.number().int().positive(),
    merged: z.boolean().optional(),
    merge_commit_sha: z.string().nullable().optional(),
    head: z.object({
      ref: z.string().max(255),
      // head.repo is null when the fork was deleted. Our branches live in the same repository, never in a fork.
      repo: z.object({ id: z.number().int().positive() }).nullable(),
    }),
  }),
});

export type PullRequestOutcome = { status: 'processed' | 'ignored'; detail?: string };

interface FoundRow {
  id: string;
  patch_id: string;
  finding_ids: string[];
  current_status: PrStatus;
}

@Injectable()
export class GithubWriteWebhookService {
  private readonly logger = new Logger(GithubWriteWebhookService.name);

  constructor(
    private readonly db: DbService,
    @Optional() @Inject(REMEDIATION_STATE_SINK) private readonly sink?: RemediationStateSink,
  ) {}

  /**
   * @param payload  JSON.parse of the raw body, already HMAC-verified and deduped by the live webhook service
   * @param delivery GitHub delivery guid (stored on the history row for traceability)
   */
  async handlePullRequest(payload: unknown, delivery: string): Promise<PullRequestOutcome> {
    const parsed = PullRequestEventSchema.safeParse(payload);
    if (!parsed.success) return { status: 'ignored', detail: 'unexpected pull_request payload' };
    const ev = parsed.data;
    const pr = ev.pull_request;

    let target: PrStatus;
    let outcome: PrOutcome;
    if (ev.action === 'closed') {
      target = pr.merged === true ? 'merged' : 'closed_unmerged';
      outcome = pr.merged === true ? 'merged' : 'closed_unmerged';
    } else if (ev.action === 'reopened') {
      target = 'pr_open';
      outcome = 'reopened';
    } else {
      return { status: 'ignored', detail: 'action not handled' };
    }
    // Only PRs from our own fix branches, from the same repository (not a fork), are even looked up.
    if (!ev.installation || !isAuditFixBranchName(pr.head.ref) || pr.head.repo?.id !== ev.repository.id) {
      return { status: 'ignored', detail: 'not an audit fix pull request' };
    }
    const mergeSha = target === 'merged' && pr.merge_commit_sha && /^[0-9a-f]{40}$/.test(pr.merge_commit_sha) ? pr.merge_commit_sha : null;

    // Cross-tenant, read-only lookup through the live SECURITY DEFINER function (same as the live push handler).
    const orgs = await this.db.withoutTenant(async (c) => {
      const r = await c.query<{ org_id: string; installation_row_id: string }>(
        'SELECT org_id, installation_row_id FROM github_webhook_find_org($1::bigint)',
        [ev.installation!.id],
      );
      return r.rows;
    });

    let handled = 0;
    for (const org of orgs) {
      const did = await this.db.withTenant({ orgId: org.org_id, userId: GITHUB_SYSTEM_USER_ID }, async (client) => {
        const found = await client.query<FoundRow>(
          `SELECT p.id, p.patch_id, p.finding_ids, p.current_status
             FROM remediation_prs p
             JOIN github_repos r ON r.id = p.repo_row_id AND r.org_id = p.org_id
            WHERE p.org_id = $1 AND p.installation_row_id = $2 AND r.github_repo_id = $3::bigint
              AND p.pr_number = $4 AND p.head_branch = $5
            FOR UPDATE OF p`,
          [org.org_id, org.installation_row_id, ev.repository.id, pr.number, pr.head.ref],
        );
        const row = found.rows[0];
        if (!row || row.current_status === target) return false; // unknown PR, or a redelivery already applied

        const ins = (status: PrStatus, reason: string | null, sha: string | null) =>
          client.query(
            `INSERT INTO remediation_pr_status_history (org_id, pr_id, status, reason, actor_user_id, github_delivery, merge_commit_sha)
             VALUES ($1, $2, $3, $4, NULL, $5, $6)`,
            [org.org_id, row.id, status, reason, delivery, sha],
          );
        // A missed 'reopened' event: closed -> merged is not a legal edge, so record the reopen first (flagged as inferred).
        if (target === 'merged' && row.current_status === 'closed_unmerged') await ins('pr_open', 'reopen_inferred', null);
        // The DB trigger rejects any other illegal edge (e.g. anything after 'merged'); that error aborts this org's update.
        await ins(target, null, mergeSha);

        await insertWriteAudit(client, {
          orgId: org.org_id,
          userId: null,
          action: outcome === 'merged' ? 'remediation.pr_merged' : outcome === 'reopened' ? 'remediation.pr_reopened' : 'remediation.pr_closed',
          resourceType: 'remediation_pr',
          resourceId: row.id,
          metadata: { prNumber: pr.number },
        });
        await this.sink?.onPrOutcome(client, {
          orgId: org.org_id,
          patchId: row.patch_id,
          findingIds: row.finding_ids,
          outcome,
          mergeCommitSha: mergeSha,
        });
        return true;
      }).catch((err: unknown) => {
        // Message only (never a token or payload text). One org failing must not block the others.
        this.logger.warn(`pull_request ${delivery}: could not apply for one org: ${(err as Error).message}`);
        return false;
      });
      if (did) handled++;
    }
    return handled > 0 ? { status: 'processed', detail: `updated ${handled}` } : { status: 'ignored', detail: 'no matching record' };
  }
}
