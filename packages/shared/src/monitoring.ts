// Continuous monitoring: schedule wire types and a small, dependency-free cron-subset engine (Phase 7c).
//
// Grammar (UTC only, 5 fields):  minute hour day-of-month month day-of-week
//   field := '*' | list ; list := item (',' item)* ; item := base ('/' step)? ; base := '*' | n | n '-' m
//   ranges: minute 0-59, hour 0-23, dom 1-31, month 1-12, dow 0-6 (0 = Sunday; 7 is NOT accepted).
// No names (JAN, MON), no '@daily', no '?', 'L', 'W', '#'. Anything outside the grammar is rejected rather than
// guessed. When both dom and dow are restricted (not '*') a day matches if EITHER matches (classic cron rule).

import { z } from 'zod';

export const MONITORING_QUEUE = 'monitoring-rescan';

/** Absolute floor for any schedule, regardless of plan (the plan can only raise it). */
export const MONITORING_MIN_INTERVAL_MINUTES = 60;
/** How many future runs are examined when checking the minimum interval. */
const INTERVAL_PROBE_RUNS = 8;
/** Search horizon for the next run, in days (covers Feb 29 and rare dom/month combinations). */
const HORIZON_DAYS = 366 * 5;

export interface CronSets {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  doms: ReadonlySet<number>;
  months: ReadonlySet<number>;
  dows: ReadonlySet<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

const FIELD_RANGES: [string, number, number][] = [
  ['minute', 0, 59],
  ['hour', 0, 23],
  ['day-of-month', 1, 31],
  ['month', 1, 12],
  ['day-of-week', 0, 6],
];

function parseField(raw: string, name: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  if (raw.length === 0 || raw.length > 40) throw new Error(`invalid ${name} field`);
  for (const item of raw.split(',')) {
    const m = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(item);
    if (!m) throw new Error(`invalid ${name} field`);
    const base = m[1]!;
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) throw new Error(`invalid step in ${name} field`);
    let lo: number;
    let hi: number;
    if (base === '*') {
      lo = min;
      hi = max;
    } else if (base.includes('-')) {
      const [a, b] = base.split('-').map(Number) as [number, number];
      lo = a;
      hi = b;
    } else {
      lo = Number(base);
      // "5/15" means 5,20,35,... to the end of the range (cron convention).
      hi = m[2] === undefined ? lo : max;
    }
    if (lo < min || hi > max || lo > hi) throw new Error(`${name} out of range ${min}-${max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** Throws Error('...') with a plain message on any invalid expression. */
export function parseCron(expr: string): CronSets {
  if (typeof expr !== 'string' || expr.length > 100) throw new Error('schedule is too long');
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('schedule must have exactly 5 fields');
  const sets = parts.map((p, i) => {
    const [name, min, max] = FIELD_RANGES[i]!;
    return parseField(p, name, min, max);
  });
  return {
    minutes: sets[0]!,
    hours: sets[1]!,
    doms: sets[2]!,
    months: sets[3]!,
    dows: sets[4]!,
    domRestricted: parts[2] !== '*',
    dowRestricted: parts[4] !== '*',
  };
}

function dayMatches(c: CronSets, y: number, mo: number, d: number): boolean {
  if (!c.months.has(mo + 1)) return false;
  const dow = new Date(Date.UTC(y, mo, d)).getUTCDay();
  const domOk = c.doms.has(d);
  const dowOk = c.dows.has(dow);
  if (c.domRestricted && c.dowRestricted) return domOk || dowOk;
  return domOk && dowOk;
}

/**
 * First run strictly AFTER `after` (UTC, minute resolution), or null when none exists inside the horizon
 * (e.g. "0 0 31 2 *"). Walks day by day, then picks the first matching hour/minute: at most ~1,800 day steps.
 */
export function nextCronRun(expr: string | CronSets, after: Date): Date | null {
  const c = typeof expr === 'string' ? parseCron(expr) : expr;
  const hours = [...c.hours].sort((a, b) => a - b);
  const minutes = [...c.minutes].sort((a, b) => a - b);
  // Start from the next whole minute.
  const startMs = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const start = new Date(startMs);
  const y0 = start.getUTCFullYear();
  const mo0 = start.getUTCMonth();
  const d0 = start.getUTCDate();
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const day = new Date(Date.UTC(y0, mo0, d0 + i));
    const y = day.getUTCFullYear();
    const mo = day.getUTCMonth();
    const d = day.getUTCDate();
    if (!dayMatches(c, y, mo, d)) continue;
    for (const h of hours) {
      for (const mi of minutes) {
        const t = Date.UTC(y, mo, d, h, mi);
        if (t >= startMs) return new Date(t);
      }
    }
  }
  return null;
}

/** Smallest gap, in minutes, among the next few runs after `from`. null if fewer than two runs exist. */
export function minIntervalMinutes(expr: string, from: Date): number | null {
  const c = parseCron(expr);
  let prev = nextCronRun(c, from);
  let min: number | null = null;
  for (let i = 0; i < INTERVAL_PROBE_RUNS && prev; i++) {
    const nxt = nextCronRun(c, prev);
    if (!nxt) break;
    const gap = Math.round((nxt.getTime() - prev.getTime()) / 60_000);
    min = min === null ? gap : Math.min(min, gap);
    prev = nxt;
  }
  return min;
}

/**
 * Validation result for the API and the UI. Pure so both sides agree.
 * `minIntervalMin` is max(plan limit, MONITORING_MIN_INTERVAL_MINUTES).
 */
export function validateSchedule(
  expr: string,
  minIntervalMin: number,
  from: Date,
): { ok: true; nextRunAt: Date } | { ok: false; reason: string } {
  let sets: CronSets;
  try {
    sets = parseCron(expr);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  const next = nextCronRun(sets, from);
  if (!next) return { ok: false, reason: 'this schedule never runs' };
  const floor = Math.max(minIntervalMin, MONITORING_MIN_INTERVAL_MINUTES);
  const gap = minIntervalMinutes(expr, from);
  // Inspect the PROBED gap, not just the first: "0,5 * * * *" has a 5-minute gap after the first run.
  if (gap !== null && gap < floor) {
    return { ok: false, reason: `runs must be at least ${floor} minutes apart on your plan` };
  }
  return { ok: true, nextRunAt: next };
}

// ------------------------------------------------------------------ API types
/** 'custom' is excluded: it needs a hand-picked module list, which a schedule does not carry. */
export const MONITORING_PROFILES = ['quick', 'standard', 'deep'] as const;
export const MonitoringProfileSchema = z.enum(MONITORING_PROFILES);
export type MonitoringProfile = z.infer<typeof MonitoringProfileSchema>;

export const MonitoringScheduleRequestSchema = z
  .object({
    projectId: z.string().uuid(),
    cron: z.string().trim().min(9).max(100),
    profile: MonitoringProfileSchema,
  })
  .strict();
export type MonitoringScheduleRequest = z.infer<typeof MonitoringScheduleRequestSchema>;

export const MonitoringScheduleUpdateSchema = z
  .object({
    cron: z.string().trim().min(9).max(100).optional(),
    profile: MonitoringProfileSchema.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'nothing to update' });
export type MonitoringScheduleUpdate = z.infer<typeof MonitoringScheduleUpdateSchema>;

export const MONITORING_SKIP_REASONS = [
  'paused',
  'monthly_run_limit',
  'previous_run_in_progress',
  'no_snapshot',
  'project_missing',
  'feature_disabled',
  'start_failed',
] as const;
export type MonitoringSkipReason = (typeof MONITORING_SKIP_REASONS)[number];

export interface MonitoringScheduleDto {
  id: string;
  projectId: string;
  cron: string;
  profile: MonitoringProfile;
  paused: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  createdAt: string;
}

export interface MonitoringRunDto {
  id: string;
  scheduleId: string;
  projectId: string;
  slotAt: string;
  status: 'queued' | 'started' | 'skipped' | 'failed';
  skipReason: MonitoringSkipReason | null;
  auditId: string | null;
}

export interface MonitoringOverviewDto {
  /** false while the MONITORING_ENABLED flag is off: schedules are stored but nothing runs. */
  enabled: boolean;
  limits: { maxSchedules: number; minIntervalMin: number; runsPerMonth: number; runsUsedThisMonth: number };
  schedules: MonitoringScheduleDto[];
  recentRuns: MonitoringRunDto[];
}

/** Job payload on queue 'monitoring-rescan'. Ids only, never findings or tokens. */
export interface MonitoringRescanJobData {
  scheduleId: string;
  orgId: string;
  /** ISO time of the planned slot; with scheduleId it is the idempotency key. */
  slotAt: string;
}
