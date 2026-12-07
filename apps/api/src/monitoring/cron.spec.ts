// Jest. Pure schedule engine (packages/shared/src/monitoring.ts), all times UTC, fixed inputs.
// Calendar facts used: 2026-06-10 is a Wednesday; 2028 is a leap year.
import { minIntervalMinutes, nextCronRun, parseCron, validateSchedule } from '@audit/shared';

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const next = (cron: string, after: string) => iso(nextCronRun(cron, new Date(after)));

describe('parseCron', () => {
  it.each([
    '* * * * *',
    '0 3 * * *',
    '*/15 * * * *',
    '5/20 * * * *',
    '0 9-17 * * 1-5',
    '0 0,12 * * *',
    '30 4 1 * *',
    '0 0 29 2 *',
    '  0   3  *  *  * ', // extra whitespace is tolerated
  ])('accepts %p', (c) => {
    expect(() => parseCron(c)).not.toThrow();
  });

  it.each([
    '',
    '* * * *', // 4 fields
    '* * * * * *', // 6 fields
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * 32 * *',
    '* * * 13 *',
    '* * * 0 *',
    '0 0 * * 7', // 7 is not accepted for Sunday
    '*/0 * * * *',
    '5-1 * * * *',
    '@daily',
    '0 0 * * MON',
    '0 0 * JAN *',
    '? * * * *',
    'L * * * *',
    '0 0 * * 1#2',
    '0 0 * * 1,',
    `${'1,'.repeat(30)}1 * * * *`,
    'x'.repeat(101),
  ])('rejects %p', (c) => {
    expect(() => parseCron(c)).toThrow();
  });

  it('error messages never echo the submitted text', () => {
    try {
      parseCron("0 0 * * ';DROP TABLE x;--");
    } catch (e) {
      expect((e as Error).message).not.toContain('DROP');
    }
    expect.assertions(1);
  });
});

describe('nextCronRun', () => {
  it('is strictly AFTER the reference time (minute resolution)', () => {
    expect(next('0 3 * * *', '2026-06-10T02:59:30Z')).toBe('2026-06-10T03:00:00.000Z');
    expect(next('0 3 * * *', '2026-06-10T03:00:00Z')).toBe('2026-06-11T03:00:00.000Z');
    expect(next('0 3 * * *', '2026-06-10T03:00:01Z')).toBe('2026-06-11T03:00:00.000Z');
  });

  it('steps and lists', () => {
    expect(next('*/15 * * * *', '2026-06-10T12:07:00Z')).toBe('2026-06-10T12:15:00.000Z');
    expect(next('*/15 * * * *', '2026-06-10T12:45:00Z')).toBe('2026-06-10T13:00:00.000Z');
    expect(next('5/20 * * * *', '2026-06-10T12:00:00Z')).toBe('2026-06-10T12:05:00.000Z'); // 5,25,45
    expect(next('5/20 * * * *', '2026-06-10T12:25:00Z')).toBe('2026-06-10T12:45:00.000Z');
    expect(next('0 0,12 * * *', '2026-06-10T00:00:00Z')).toBe('2026-06-10T12:00:00.000Z');
  });

  it('rolls over day, month and year', () => {
    expect(next('0 0 * * *', '2026-12-31T23:59:00Z')).toBe('2027-01-01T00:00:00.000Z');
    expect(next('30 4 1 * *', '2026-06-10T00:00:00Z')).toBe('2026-07-01T04:30:00.000Z');
  });

  it('day of week: next Monday 09:00 after a Wednesday', () => {
    expect(next('0 9 * * 1', '2026-06-10T10:00:00Z')).toBe('2026-06-15T09:00:00.000Z');
  });

  it('when BOTH day-of-month and day-of-week are restricted, either may match (classic cron)', () => {
    // 13th OR Friday: the first Friday after 1 June 2026 is 5 June.
    expect(next('0 0 13 * 5', '2026-06-01T00:00:00Z')).toBe('2026-06-05T00:00:00.000Z');
  });

  it('finds 29 February only in leap years', () => {
    expect(next('0 0 29 2 *', '2026-03-01T00:00:00Z')).toBe('2028-02-29T00:00:00.000Z');
  });

  it('returns null for a schedule that can never fire (31 February)', () => {
    expect(next('0 0 31 2 *', '2026-01-01T00:00:00Z')).toBeNull();
  });

  it('is pure: the reference Date is not mutated', () => {
    const t = new Date('2026-06-10T12:00:00Z');
    nextCronRun('*/5 * * * *', t);
    expect(t.toISOString()).toBe('2026-06-10T12:00:00.000Z');
  });

  it('every produced time matches the expression (property check over a day of references)', () => {
    const c = parseCron('10,40 8-10 * * 1-5');
    let ref = new Date('2026-06-08T00:00:00Z'); // Monday
    for (let i = 0; i < 40; i++) {
      const n = nextCronRun(c, ref)!;
      expect(n.getTime()).toBeGreaterThan(ref.getTime());
      expect([10, 40]).toContain(n.getUTCMinutes());
      expect([8, 9, 10]).toContain(n.getUTCHours());
      expect(n.getUTCDay()).toBeGreaterThanOrEqual(1);
      expect(n.getUTCDay()).toBeLessThanOrEqual(5);
      ref = n;
    }
  });
});

describe('minIntervalMinutes', () => {
  const from = new Date('2026-06-10T00:00:00Z');
  it.each([
    ['*/30 * * * *', 30],
    ['0 3 * * *', 1440],
    ['0 3 * * 1', 10080],
    ['0,5 * * * *', 5], // the SMALLEST gap, not the first one
    ['0 */6 * * *', 360],
  ])('%s -> %i minutes', (c, want) => {
    expect(minIntervalMinutes(c, from)).toBe(want);
  });
});

describe('validateSchedule', () => {
  const from = new Date('2026-06-10T00:00:00Z');

  it('accepts a daily schedule on a plan with a 1-day minimum and returns the first run', () => {
    const r = validateSchedule('0 3 * * *', 1440, from);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.nextRunAt.toISOString()).toBe('2026-06-10T03:00:00.000Z');
  });

  it('rejects runs closer together than the plan minimum', () => {
    const r = validateSchedule('0 */6 * * *', 1440, from);
    expect(r).toEqual({ ok: false, reason: 'runs must be at least 1440 minutes apart on your plan' });
  });

  it('never allows less than 60 minutes, even if a plan says 15', () => {
    expect(validateSchedule('*/30 * * * *', 15, from).ok).toBe(false);
    expect(validateSchedule('0 * * * *', 15, from).ok).toBe(true);
  });

  it('rejects an uneven schedule whose later gap is too small', () => {
    expect(validateSchedule('0,10 * * * *', 60, from).ok).toBe(false);
  });

  it('rejects syntax errors and never-firing schedules with plain reasons', () => {
    expect(validateSchedule('nonsense', 60, from)).toEqual({ ok: false, reason: 'schedule must have exactly 5 fields' });
    expect(validateSchedule('0 0 31 2 *', 60, from)).toEqual({ ok: false, reason: 'this schedule never runs' });
  });
});
