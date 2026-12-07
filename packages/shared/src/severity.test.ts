import { describe, expect, it } from 'vitest';
import { computeSeverity, RUBRIC_VERSION, severityFromCvss } from './severity.js';

const base = { moduleId: '01', scannerSeverity: 'medium', confidence: 'likely' } as const;

describe('severityFromCvss', () => {
  it.each([
    [10, 'critical'],
    [9, 'critical'],
    [8.9, 'high'],
    [7, 'high'],
    [6.9, 'medium'],
    [4, 'medium'],
    [3.9, 'low'],
    [0.1, 'low'],
    [0, 'info'],
  ] as const)('score %s -> %s', (score, sev) => {
    expect(severityFromCvss(score)).toBe(sev);
  });
});

describe('computeSeverity', () => {
  it('keeps the scanner severity when no signal applies and records the rubric version', () => {
    const r = computeSeverity(base);
    expect(r.severity).toBe('medium');
    expect(r.basis.rubricVersion).toBe(RUBRIC_VERSION);
    expect(r.basis.adjustments).toEqual([]);
    expect(r.basis.unavailableSignals).toEqual(['reachability']);
  });

  it('lists cvss, epss, kev and reachability as unavailable for a dependency finding without signals, with no adjustment', () => {
    const r = computeSeverity({ ...base, moduleId: '05' });
    expect(r.basis.unavailableSignals).toEqual(['cvss', 'epss', 'kev', 'reachability']);
    expect(r.severity).toBe('medium');
  });

  it('uses the CVSS band as base and records the adjustment', () => {
    const r = computeSeverity({ ...base, moduleId: '05', cvssScore: 9.8 });
    expect(r.severity).toBe('critical');
    expect(r.basis.adjustments[0]).toMatchObject({ rule: 'cvss_base', from: 'medium', to: 'critical' });
    expect(r.basis.unavailableSignals).not.toContain('cvss');
  });

  it('ignores an out-of-range CVSS score', () => {
    const r = computeSeverity({ ...base, moduleId: '05', cvssScore: 42 });
    expect(r.severity).toBe('medium');
    expect(r.basis.cvssScore).toBeNull();
  });

  it('raises one step for KEV and never above critical', () => {
    expect(computeSeverity({ ...base, kev: true }).severity).toBe('high');
    expect(computeSeverity({ ...base, scannerSeverity: 'critical', kev: true }).severity).toBe('critical');
  });

  it('raises only one step when KEV and high EPSS both apply', () => {
    const r = computeSeverity({ ...base, kev: true, epss: 0.9 });
    expect(r.severity).toBe('high');
    expect(r.basis.adjustments).toHaveLength(1);
  });

  it('raises one step for EPSS at the threshold but not below', () => {
    expect(computeSeverity({ ...base, epss: 0.5 }).severity).toBe('high');
    expect(computeSeverity({ ...base, epss: 0.49 }).severity).toBe('medium');
  });

  it('lowers one step for unreachable and never below info', () => {
    expect(computeSeverity({ ...base, reachability: 'unreachable' }).severity).toBe('low');
    expect(computeSeverity({ ...base, scannerSeverity: 'info', reachability: 'unreachable' }).severity).toBe('info');
  });

  it('does not adjust for reachability unknown or reachable', () => {
    expect(computeSeverity({ ...base, reachability: 'unknown' }).severity).toBe('medium');
    const r = computeSeverity({ ...base, reachability: 'reachable' });
    expect(r.severity).toBe('medium');
    expect(r.basis.unavailableSignals).not.toContain('reachability');
  });

  it('applies exploit raise before the reachability drop', () => {
    const r = computeSeverity({ ...base, kev: true, reachability: 'unreachable' });
    expect(r.severity).toBe('medium');
    expect(r.basis.adjustments.map((a) => a.rule)).toEqual(['kev_listed', 'unreachable']);
  });

  it('does not change severity because of confidence', () => {
    expect(computeSeverity({ ...base, confidence: 'fp_candidate' }).severity).toBe('medium');
  });
});
