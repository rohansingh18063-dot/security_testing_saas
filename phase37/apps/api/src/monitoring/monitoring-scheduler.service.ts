import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { nextCronRun } from '@audit/shared';
import { DbService } from '../db/db.service';
import { isMonitoringEnabled } from './monitoring.config';
import { RESCAN_QUEUE, type RescanQueue } from './monitoring.ports';

/** Background work has no user; RLS only needs a UUID-shaped id (same convention as github-support.ts). */
export const MONITORING_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

const TICK_MS = 30_000;
const BATCH = 50;

/**
 * Turns "this schedule is due" into a queued rescan job. Safe with several API replicas: monitoring_claim_due()
 * (SECURITY DEFINER, FOR UPDATE SKIP LOCKED) hands each due schedule to exactly one replica and parks its next_run_at
 * 10 minutes ahead as a lease; this service then sets the real next_run_at in the same tenant transaction that
 * records the run, so the slot is accounted for atomically.
 *
 * Missed slots are NOT back-filled: if the API was down for three days, one rescan runs now, and the next slot is the
 * first one after "now". A scan storm after an outage would only burn the customer's budget.
 * The queue add happens AFTER commit; if it fails the run is marked failed/start_failed (visible in the history),
 * never lost silently.
 */
@Injectable()
export class MonitoringSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitoringSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DbService,
    @Inject(RESCAN_QUEUE) private readonly queue: RescanQueue,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass; public so tests can drive it. Returns the number of jobs queued. */
  async tick(now: Date = new Date()): Promise<number> {
    if (!isMonitoringEnabled()) return 0; // claim nothing: due schedules simply stay due
    if (this.running) return 0;
    this.running = true;
    try {
      // withoutTenant is correct: monitoring_claim_due is a SECURITY DEFINER function returning only ids and a slot.
      const claimed = await this.db.withoutTenant((client) =>
        client.query<{ schedule_id: string; org_id: string; slot_at: Date }>(`SELECT schedule_id, org_id, slot_at FROM monitoring_claim_due($1)`, [BATCH]),
      );
      let queued = 0;
      for (const c of claimed.rows) {
        try {
          if (await this.planOne(c.org_id, c.schedule_id, c.slot_at, now)) queued++;
        } catch (e) {
          // Ids only. The 10-minute lease expires and the schedule becomes due again.
          this.logger.warn(`schedule ${c.schedule_id} could not be planned: ${(e as Error)?.name ?? 'Error'}`);
        }
      }
      return queued;
    } catch (e) {
      this.logger.warn(`scheduler tick failed: ${(e as Error)?.name ?? 'Error'}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async planOne(orgId: string, scheduleId: string, slotAt: Date, now: Date): Promise<boolean> {
    const run = await this.db.withTenant({ orgId, userId: MONITORING_SYSTEM_USER_ID }, async (client) => {
      const sched = await client.query<{ cron: string; project_id: string; paused: boolean }>(
        `SELECT cron, project_id, paused FROM monitoring_schedules WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [scheduleId, orgId],
      );
      const s = sched.rows[0];
      if (!s) return null; // deleted between claim and now
      // First slot strictly after now: no back-fill. A cron that can no longer fire parks the schedule far ahead.
      const next = nextCronRun(s.cron, now) ?? new Date(now.getTime() + 365 * 86_400_000);
      await client.query(`UPDATE monitoring_schedules SET next_run_at = $2, last_run_at = $3, updated_at = now() WHERE id = $1`, [scheduleId, next, now]);
      if (s.paused) return null; // paused between claim and now: just advance, no run
      const ins = await client.query<{ id: string }>(
        `INSERT INTO monitoring_runs (org_id, schedule_id, project_id, slot_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (schedule_id, slot_at) DO NOTHING RETURNING id`,
        [orgId, scheduleId, s.project_id, slotAt],
      );
      return ins.rows[0] ? { runId: ins.rows[0].id } : null; // conflict = this slot was already planned
    });
    if (!run) return false;

    try {
      await this.queue.enqueue({ scheduleId, orgId, slotAt: slotAt.toISOString() });
      return true;
    } catch {
      await this.db.withTenant({ orgId, userId: MONITORING_SYSTEM_USER_ID }, (client) =>
        client.query(`UPDATE monitoring_runs SET status = 'failed', skip_reason = 'start_failed', updated_at = now() WHERE id = $1`, [run.runId]),
      );
      return false;
    }
  }
}
