// Jest. Pure rule checks.
import { STARTED_RUNS_IN_MONTH_SQL, checkSchedule } from './monitoring-limits';

const NOW = new Date('2026-06-10T00:00:00Z');
const free = { maxSchedules: 1, minIntervalMin: 1440, runsPerMonth: 31 };

describe('checkSchedule', () => {
  it('accepts a daily schedule under the limits', () => {
    const r = checkSchedule(free, 0, '0 3 * * *', NOW, true);
    expect(r.ok).toBe(true);
  });

  it('refuses one schedule too many, in plain language', () => {
    expect(checkSchedule(free, 1, '0 3 * * *', NOW, true)).toEqual({
      ok: false,
      code: 'schedule_limit_reached',
      message: 'Your plan allows 1 scheduled project(s)',
    });
  });

  it('a plan with zero schedules says the plan does not include re-scans', () => {
    const r = checkSchedule({ ...free, maxSchedules: 0 }, 0, '0 3 * * *', NOW, true);
    expect(r).toMatchObject({ ok: false, code: 'schedule_limit_reached', message: 'Your plan does not include scheduled re-scans' });
  });

  it('editing an existing schedule does not count against the schedule limit', () => {
    expect(checkSchedule(free, 1, '0 4 * * *', NOW, false).ok).toBe(true);
  });

  it('enforces the plan minimum interval and the 60-minute global floor', () => {
    expect(checkSchedule(free, 0, '0 */12 * * *', NOW, true)).toMatchObject({ ok: false, code: 'invalid_schedule' });
    const generous = { maxSchedules: 5, minIntervalMin: 15, runsPerMonth: 1000 };
    expect(checkSchedule(generous, 0, '*/30 * * * *', NOW, true)).toMatchObject({ ok: false, code: 'invalid_schedule' });
    expect(checkSchedule(generous, 0, '0 * * * *', NOW, true).ok).toBe(true);
  });

  it('rejects garbage without echoing it', () => {
    const r = checkSchedule(free, 0, "'; DROP TABLE monitoring_schedules; --", NOW, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain('DROP');
  });
});

describe('STARTED_RUNS_IN_MONTH_SQL', () => {
  it('builds both bounds in UTC and uses bound parameters only', () => {
    expect(STARTED_RUNS_IN_MONTH_SQL).toContain("AT TIME ZONE 'UTC'");
    expect(STARTED_RUNS_IN_MONTH_SQL).toContain('$1');
    expect(STARTED_RUNS_IN_MONTH_SQL).toContain('$2');
    expect(STARTED_RUNS_IN_MONTH_SQL).toContain("status = 'started'");
  });
});
