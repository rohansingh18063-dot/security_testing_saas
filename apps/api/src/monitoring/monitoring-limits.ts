import { MONITORING_MIN_INTERVAL_MINUTES, validateSchedule } from '@audit/shared';

/**
 * Runs that actually started this UTC month. $1 = org id, $2 = month start 'YYYY-MM-DD' (from periodFor).
 * The bounds are built in UTC explicitly: comparing a timestamptz to a bare date would use the session time zone.
 */
export const STARTED_RUNS_IN_MONTH_SQL = `SELECT count(*) AS n FROM monitoring_runs
  WHERE org_id = $1 AND status = 'started'
    AND created_at >= ($2::date::timestamp AT TIME ZONE 'UTC')
    AND created_at <  (($2::date + interval '1 month')::timestamp AT TIME ZONE 'UTC')`;

/** Per-org limits, taken from the plan (billing/plan.service.ts). They apply whether or not billing is enabled. */
export interface MonitoringLimits {
  maxSchedules: number;
  minIntervalMin: number;
  runsPerMonth: number;
}

export type ScheduleCheck =
  | { ok: true; nextRunAt: Date }
  | { ok: false; code: 'invalid_schedule' | 'schedule_limit_reached'; message: string };

/**
 * Pure rule check for creating or changing a schedule.
 *  - the cron must parse in the supported subset (shared/monitoring.ts) and actually fire;
 *  - consecutive runs must be at least max(plan minimum, 60) minutes apart (probed over the next 8 runs);
 *  - creating one more must not exceed the plan's schedule count. `existingCount` excludes the schedule being edited.
 * Messages are plain language and never echo the submitted text.
 */
export function checkSchedule(limits: MonitoringLimits, existingCount: number, cron: string, now: Date, isNew: boolean): ScheduleCheck {
  if (isNew && existingCount >= limits.maxSchedules) {
    return {
      ok: false,
      code: 'schedule_limit_reached',
      message: limits.maxSchedules === 0 ? 'Your plan does not include scheduled re-scans' : `Your plan allows ${limits.maxSchedules} scheduled project(s)`,
    };
  }
  const v = validateSchedule(cron, Math.max(limits.minIntervalMin, MONITORING_MIN_INTERVAL_MINUTES), now);
  if (!v.ok) return { ok: false, code: 'invalid_schedule', message: v.reason };
  return { ok: true, nextRunAt: v.nextRunAt };
}
