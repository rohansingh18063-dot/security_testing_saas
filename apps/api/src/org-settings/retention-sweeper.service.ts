import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DeletionQueueService } from './deletion-queue.service';
import { SourceDeletionService, SYSTEM_USER_ID } from './source-deletion.service';

export const DEFAULT_MAX_ORGS_PER_RUN = 200;
export const DEFAULT_MAX_PROJECTS_PER_ORG = 50;
export const DEFAULT_MAX_RUN_MS = 4 * 60_000;
/** source_retention_days = 0 safety net: the finish hook normally acts at once; this catches a lost enqueue. */
const ZERO_GRACE_SECONDS = 3600;

export type SweepOptions = { maxOrgs?: number; maxProjectsPerOrg?: number; maxRunMs?: number; now?: () => number };
export type SweepSummary = {
  orgsListed: number;
  orgsSwept: number;
  orgsFailed: number;
  deletionsRequested: number;
  stoppedByTimeCap: boolean;
};

/**
 * Retention sweeper for raw source (uploads, snapshots, history bundles, manifests) of projects whose newest source is
 * older than the org's source_retention_days.
 *
 * Scheduled by RetentionSchedulerService (a repeatable BullMQ job). One run: retention_list_due_orgs() (migration
 * 0036, SECURITY DEFINER, read-only) lists orgs with due projects via withoutTenant; each org is then swept inside its
 * own tenant context (sweepOrg), so RLS applies. Each org is isolated: one failure is counted and logged, the run
 * goes on. Caps: orgs per run, projects per org, wall-clock time. Idempotent: the 0012 unique index allows one open
 * deletion per project, and projects with an open deletion or running audit are not selected.
 *
 * source_retention_days = 0 is primarily handled by the 'source-retention-zero' finish hook; here it is a safety net
 * (source older than one hour with no running audit).
 */
@Injectable()
export class RetentionSweeperService {
  private readonly logger = new Logger(RetentionSweeperService.name);

  constructor(
    private readonly db: DbService,
    private readonly queue: DeletionQueueService,
    private readonly deletions: SourceDeletionService,
  ) {}

  /** One run over all due orgs. Never throws. Logs ids and counts only. */
  async sweepAll(opts: SweepOptions = {}): Promise<SweepSummary> {
    const now = opts.now ?? Date.now;
    const started = now();
    const maxRunMs = opts.maxRunMs ?? DEFAULT_MAX_RUN_MS;
    const summary: SweepSummary = {
      orgsListed: 0,
      orgsSwept: 0,
      orgsFailed: 0,
      deletionsRequested: 0,
      stoppedByTimeCap: false,
    };
    let orgs: string[] = [];
    try {
      orgs = await this.db.withoutTenant(async (client) => {
        const r = await client.query<{ org_id: string }>('SELECT org_id FROM retention_list_due_orgs($1::int)', [
          opts.maxOrgs ?? DEFAULT_MAX_ORGS_PER_RUN,
        ]);
        return r.rows.map((x) => x.org_id);
      });
    } catch (err) {
      this.logger.error(`Retention org listing failed: ${(err as Error).message}`);
      return summary;
    }
    summary.orgsListed = orgs.length;
    for (const orgId of orgs) {
      if (now() - started > maxRunMs) {
        summary.stoppedByTimeCap = true;
        break;
      }
      try {
        const ids = await this.sweepOrg(orgId, opts.maxProjectsPerOrg ?? DEFAULT_MAX_PROJECTS_PER_ORG);
        summary.orgsSwept++;
        summary.deletionsRequested += ids.length;
      } catch (err) {
        summary.orgsFailed++;
        this.logger.error(`Retention sweep failed org=${orgId}: ${(err as Error).message}`);
      }
    }
    this.logger.log(
      `Retention sweep listed=${summary.orgsListed} swept=${summary.orgsSwept} failed=${summary.orgsFailed} ` +
        `requested=${summary.deletionsRequested} timeCap=${summary.stoppedByTimeCap}`,
    );
    return summary;
  }

  /** Manual, one org: projects whose NEWEST undeleted source is past retention. Returns the deletion ids. */
  async sweepOrg(orgId: string, maxProjects = DEFAULT_MAX_PROJECTS_PER_ORG): Promise<string[]> {
    const created = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const pol = await client.query<{ source_retention_days: number }>(
        'SELECT source_retention_days FROM org_policies WHERE org_id = $1::uuid',
        [orgId],
      );
      const days = pol.rows[0]?.source_retention_days ?? 30;
      const thresholdSeconds = days <= 0 ? ZERO_GRACE_SECONDS : days * 86_400;

      const due = await client.query<{ project_id: string }>(
        `WITH src AS (
           SELECT project_id, created_at FROM uploads   WHERE org_id = $1::uuid AND object_deleted_at IS NULL
           UNION ALL
           SELECT project_id, created_at FROM snapshots WHERE org_id = $1::uuid AND object_deleted_at IS NULL
         )
         SELECT project_id FROM src s
          GROUP BY project_id
         HAVING max(created_at) < now() - make_interval(secs => $2::float8)
            AND NOT EXISTS (SELECT 1 FROM audits a WHERE a.project_id = s.project_id
                              AND a.status IN ('created', 'queued', 'running'))
            AND NOT EXISTS (SELECT 1 FROM source_deletions d WHERE d.project_id = s.project_id
                              AND d.status IN ('queued', 'running'))
          ORDER BY max(created_at) ASC
          LIMIT $3::int`,
        [orgId, thresholdSeconds, maxProjects],
      );

      const out: { deletionId: string; projectId: string }[] = [];
      for (const r of due.rows) {
        const id = await this.deletions.insertSystemRequest(client, orgId, r.project_id, 'retention');
        if (id !== null) out.push({ deletionId: id, projectId: r.project_id });
      }
      return out;
    });

    for (const c of created) {
      try {
        await this.queue.enqueueDeletion({ deletionId: c.deletionId, orgId, projectId: c.projectId });
      } catch (err) {
        this.logger.error(`Retention enqueue failed deletion=${c.deletionId}: ${(err as Error).message}`);
      }
    }
    this.logger.log(`Retention sweep org=${orgId} requested=${created.length}`);
    return created.map((c) => c.deletionId);
  }
}
