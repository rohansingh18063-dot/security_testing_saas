import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  MonitoringScheduleRequestSchema,
  MonitoringScheduleUpdateSchema,
  nextCronRun,
  periodFor,
  type MonitoringOverviewDto,
  type MonitoringProfile,
  type MonitoringRunDto,
  type MonitoringScheduleDto,
  type MonitoringSkipReason,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { PlanService } from '../billing/plan.service';
import { DbService } from '../db/db.service';
import { isMonitoringEnabled } from './monitoring.config';
import { STARTED_RUNS_IN_MONTH_SQL, checkSchedule, type MonitoringLimits } from './monitoring-limits';

interface ScheduleRow {
  id: string;
  project_id: string;
  cron: string;
  profile: MonitoringProfile;
  paused: boolean;
  next_run_at: Date;
  last_run_at: Date | null;
  created_at: Date;
}
const COLS = `id, project_id, cron, profile, paused, next_run_at, last_run_at, created_at`;

const toDto = (r: ScheduleRow): MonitoringScheduleDto => ({
  id: r.id,
  projectId: r.project_id,
  cron: r.cron,
  profile: r.profile,
  paused: r.paused,
  nextRunAt: r.next_run_at.toISOString(),
  lastRunAt: r.last_run_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
});

const invalid = (code: string, message: string): BadRequestException => new BadRequestException({ code, message });

@Injectable()
export class MonitoringService {
  constructor(
    private readonly db: DbService,
    private readonly plans: PlanService,
  ) {}

  private async limits(client: PoolClient, orgId: string): Promise<MonitoringLimits> {
    const p = await this.plans.planForOrg(client, orgId);
    return { maxSchedules: p.maxMonitoringSchedules, minIntervalMin: p.monitoringMinIntervalMin, runsPerMonth: p.monitoringRunsPerMonth };
  }

  overview(user: AuthUser, now: Date = new Date()): Promise<MonitoringOverviewDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const limits = await this.limits(client, user.orgId);
      const month = periodFor(now).start;
      const [schedules, runs, used] = await Promise.all([
        client.query<ScheduleRow>(`SELECT ${COLS} FROM monitoring_schedules WHERE org_id = $1 ORDER BY created_at`, [user.orgId]),
        client.query<{ id: string; schedule_id: string; project_id: string; slot_at: Date; status: MonitoringRunDto['status']; skip_reason: MonitoringSkipReason | null; audit_id: string | null }>(
          `SELECT id, schedule_id, project_id, slot_at, status, skip_reason, audit_id FROM monitoring_runs
            WHERE org_id = $1 ORDER BY slot_at DESC LIMIT 30`,
          [user.orgId],
        ),
        client.query<{ n: string }>(STARTED_RUNS_IN_MONTH_SQL, [user.orgId, month]),
      ]);
      return {
        enabled: isMonitoringEnabled(),
        limits: { ...limits, runsUsedThisMonth: Number(used.rows[0]?.n ?? 0) },
        schedules: schedules.rows.map(toDto),
        recentRuns: runs.rows.map((r) => ({
          id: r.id,
          scheduleId: r.schedule_id,
          projectId: r.project_id,
          slotAt: r.slot_at.toISOString(),
          status: r.status,
          skipReason: r.skip_reason,
          auditId: r.audit_id,
        })),
      };
    });
  }

  /** Owner only (controller). One schedule per project (DB UNIQUE), within the plan's count and interval limits. */
  async create(user: AuthUser, body: unknown, now: Date = new Date()): Promise<MonitoringScheduleDto> {
    const parsed = MonitoringScheduleRequestSchema.safeParse(body ?? {});
    if (!parsed.success) throw invalid('invalid_request', 'Check the project, schedule and profile');
    const b = parsed.data;
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const project = await client.query(`SELECT 1 FROM projects WHERE id = $1 AND org_id = $2`, [b.projectId, user.orgId]);
      if (project.rows.length === 0) throw new NotFoundException('Project not found'); // RLS makes other orgs look the same
      const count = await client.query<{ n: string }>(`SELECT count(*) AS n FROM monitoring_schedules WHERE org_id = $1`, [user.orgId]);
      const check = checkSchedule(await this.limits(client, user.orgId), Number(count.rows[0]?.n ?? 0), b.cron, now, true);
      if (!check.ok) throw invalid(check.code, check.message);
      const ins = await client.query<ScheduleRow>(
        `INSERT INTO monitoring_schedules (org_id, project_id, cron, profile, next_run_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, project_id) DO NOTHING
         RETURNING ${COLS}`,
        [user.orgId, b.projectId, b.cron, b.profile, check.nextRunAt, user.userId],
      );
      if (ins.rows.length === 0) throw new ConflictException({ code: 'already_scheduled', message: 'This project already has a schedule' });
      await this.audit(client, user, 'monitoring.schedule_created', ins.rows[0]!.id, { cron: b.cron, profile: b.profile });
      return toDto(ins.rows[0]!);
    });
  }

  async update(user: AuthUser, id: string, body: unknown, now: Date = new Date()): Promise<MonitoringScheduleDto> {
    const parsed = MonitoringScheduleUpdateSchema.safeParse(body ?? {});
    if (!parsed.success) throw invalid('invalid_request', 'Nothing valid to update');
    const b = parsed.data;
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query<ScheduleRow>(`SELECT ${COLS} FROM monitoring_schedules WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, user.orgId]);
      const row = cur.rows[0];
      if (!row) throw new NotFoundException('Schedule not found');
      let next = row.next_run_at;
      const cron = b.cron ?? row.cron;
      if (b.cron !== undefined) {
        const check = checkSchedule(await this.limits(client, user.orgId), 0, cron, now, false);
        if (!check.ok) throw invalid(check.code, check.message);
        next = check.nextRunAt;
      }
      const res = await client.query<ScheduleRow>(
        `UPDATE monitoring_schedules SET cron = $3, profile = $4, next_run_at = $5, updated_at = now()
          WHERE id = $1 AND org_id = $2 RETURNING ${COLS}`,
        [id, user.orgId, cron, b.profile ?? row.profile, next],
      );
      await this.audit(client, user, 'monitoring.schedule_updated', id, { cron, profile: b.profile ?? row.profile });
      return toDto(res.rows[0]!);
    });
  }

  /** Pause keeps the schedule; nothing is claimed while paused. */
  pause(user: AuthUser, id: string): Promise<MonitoringScheduleDto> {
    return this.setPaused(user, id, true, new Date());
  }

  /**
   * Resume recomputes next_run_at from NOW (the first slot after now), so a schedule paused for a month does not
   * fire a burst of catch-up runs. The limits are re-checked: a plan downgrade while paused can make it invalid.
   */
  resume(user: AuthUser, id: string, now: Date = new Date()): Promise<MonitoringScheduleDto> {
    return this.setPaused(user, id, false, now);
  }

  private setPaused(user: AuthUser, id: string, paused: boolean, now: Date): Promise<MonitoringScheduleDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const cur = await client.query<ScheduleRow>(`SELECT ${COLS} FROM monitoring_schedules WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, user.orgId]);
      const row = cur.rows[0];
      if (!row) throw new NotFoundException('Schedule not found');
      let next = row.next_run_at;
      if (!paused) {
        const check = checkSchedule(await this.limits(client, user.orgId), 0, row.cron, now, false);
        if (!check.ok) throw invalid(check.code, check.message);
        next = nextCronRun(row.cron, now) ?? check.nextRunAt;
      }
      const res = await client.query<ScheduleRow>(
        `UPDATE monitoring_schedules SET paused = $3, next_run_at = $4, updated_at = now() WHERE id = $1 AND org_id = $2 RETURNING ${COLS}`,
        [id, user.orgId, paused, next],
      );
      await this.audit(client, user, paused ? 'monitoring.schedule_paused' : 'monitoring.schedule_resumed', id, {});
      return toDto(res.rows[0]!);
    });
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query(`DELETE FROM monitoring_schedules WHERE id = $1 AND org_id = $2`, [id, user.orgId]);
      if ((res.rowCount ?? 0) === 0) throw new NotFoundException('Schedule not found');
      await this.audit(client, user, 'monitoring.schedule_deleted', id, {});
    });
  }

  private async audit(client: PoolClient, user: AuthUser, action: string, resourceId: string, metadata: Record<string, string>): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'user', $3, 'monitoring_schedule', $4, $5::jsonb)`,
      [user.orgId, user.userId, action, resourceId, JSON.stringify(metadata)],
    );
  }
}
