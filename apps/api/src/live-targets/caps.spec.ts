import { LIVE_HARD_CAPS, LIVE_KIND_CAPS } from '@audit/shared';
import { clipTotalToPace, effectiveCeiling, resolveCaps, sanitizeCaps } from './caps';
import { LiveRefusal } from './target-validator';

describe('caps', () => {
  it('ceiling never exceeds the platform hard caps or the run-kind caps', () => {
    for (const kind of ['lighthouse', 'load', 'zap_baseline'] as const) {
      const c = effectiveCeiling(kind, {}, {});
      for (const k of Object.keys(LIVE_HARD_CAPS) as (keyof typeof LIVE_HARD_CAPS)[]) {
        expect(c[k]).toBeLessThanOrEqual(LIVE_HARD_CAPS[k]);
        expect(c[k]).toBeLessThanOrEqual(LIVE_KIND_CAPS[kind][k]);
      }
    }
  });

  it('overrides can only LOWER a limit, never raise it, even if the stored jsonb is huge', () => {
    const c = effectiveCeiling('load', { maxRps: 1_000_000, maxDurationSeconds: 60 }, { maxRps: 3 });
    expect(c.maxRps).toBe(3);
    expect(c.maxDurationSeconds).toBe(60);
    expect(c.maxTotalRequests).toBe(LIVE_KIND_CAPS.load.maxTotalRequests);
  });

  it('ignores corrupt override values', () => {
    expect(sanitizeCaps({ maxRps: -1, maxConcurrentUsers: 1.5, maxDurationSeconds: '9', junk: 5 })).toEqual({});
    expect(sanitizeCaps(null)).toEqual({});
  });

  it('REFUSES a request above the ceiling instead of silently clamping it', () => {
    const ceiling = effectiveCeiling('load', {}, {});
    expect(() => resolveCaps(ceiling, { maxRps: ceiling.maxRps + 1 })).toThrow(LiveRefusal);
    try {
      resolveCaps(ceiling, { maxConcurrentUsers: 9999 });
    } catch (e) {
      expect((e as LiveRefusal).reason).toBe('caps_exceeded');
    }
    expect(() => resolveCaps(ceiling, { maxRps: 0 })).toThrow(LiveRefusal);
  });

  it('uses the ceiling when nothing is requested and honours a lower request', () => {
    const ceiling = effectiveCeiling('load', {}, {});
    expect(resolveCaps(ceiling)).toEqual(ceiling);
    expect(resolveCaps(ceiling, { maxRps: 1 }).maxRps).toBe(1);
  });

  it('clips total requests to what rps x duration could produce', () => {
    const c = clipTotalToPace({ maxRps: 2, maxConcurrentUsers: 1, maxDurationSeconds: 10, maxTotalRequests: 5000 });
    expect(c.maxTotalRequests).toBe(20);
  });
});
