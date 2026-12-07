import { describe, expect, it } from 'vitest';
import { MODULE_REGISTRY, IMPLEMENTED_MODULES, PROFILES, type ModuleInfo, type TenantPolicy } from './modules.js';
import { buildAuditPlan } from './plan.js';
import type { DetectionResult } from './detection.js';

const policy: TenantPolicy = {
  modeBEnabled: false,
  liveScansEnabled: true,
  llmPolicy: 'zdr_only',
  hasVerifiedLiveTarget: false,
};

function detection(languages: string[]): DetectionResult {
  return {
    detectorVersion: 'test',
    languages: languages.map((name) => ({ name, fileCount: 3, confidence: 'high' as const, evidence: [] })),
    frameworks: [],
    packageManagers: [],
    infra: { docker: false, dockerCompose: false, terraform: false, kubernetes: false, githubActions: false, evidence: [] },
    monorepo: { isMonorepo: false, workspaces: [] },
    projectType: 'unknown',
    stats: { filesScanned: 3, filesSkipped: 0 },
    unsupported: [],
    unknown: [],
  };
}

const allIds = MODULE_REGISTRY.map((m) => m.id);

describe('registry', () => {
  it('has the 21 modules in order', () => {
    expect(allIds).toEqual(Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, '0')));
  });
  it('implements the Phase 1-2 modules, the Phase 3 T2 modules, live 07/08 and advisory 14, 17, 18, 21 (not 15)', () => {
    expect(IMPLEMENTED_MODULES).toEqual([
      '06', '05', '01', '13', '09', '10', '03', '04',
      '02', '11', '19', '20', '12', '07', '08', '14', '17', '18', '21',
    ]);
    expect(IMPLEMENTED_MODULES).not.toContain('15');
  });
  it('deep excludes live-target modules', () => {
    expect(PROFILES.deep).not.toContain('08');
    expect(PROFILES.quick).toEqual(['01', '05', '06', '13']);
  });
});

describe('buildAuditPlan', () => {
  it('with nothing implemented, nothing runs and everything is module_not_implemented', () => {
    const plan = buildAuditPlan({ profile: 'deep', detection: detection(['typescript']), policy, implemented: [] });
    expect(plan.willRun).toEqual([]);
    expect(plan.willNotRun.length).toBe(PROFILES.deep.length);
    expect(plan.willNotRun.every((m) => m.reasonCode === 'module_not_implemented')).toBe(true);
    expect(plan.willNotRun[0]!.reason).toMatch(/^Not built yet - planned for Phase \d$/);
  });

  it('a fake implemented list makes those modules run', () => {
    const plan = buildAuditPlan({
      profile: 'quick',
      detection: detection(['typescript']),
      policy,
      implemented: ['06', '05'],
    });
    expect(plan.willRun.map((m) => m.moduleId)).toEqual(['05', '06']);
    expect(plan.willNotRun.map((m) => m.moduleId)).toEqual(['01', '13']);
    expect(plan.estimate.seconds).toBe(150);
    expect(plan.estimate.aiCost).toBeNull();
  });

  it('python-only detection makes the frontend module stack_not_applicable', () => {
    const plan = buildAuditPlan({
      profile: 'deep',
      detection: detection(['python']),
      policy,
      implemented: allIds,
    });
    const m15 = plan.willNotRun.find((m) => m.moduleId === '15');
    expect(m15?.reasonCode).toBe('stack_not_applicable');
    expect(plan.willRun.find((m) => m.moduleId === '15')).toBeUndefined();
  });

  it('a Mode B module with Mode B disabled is mode_b_disabled with howToEnable', () => {
    const registry: ModuleInfo[] = [
      { id: '12', name: 'Testing & QA', tier: 'T3', mode: 'B', plannedPhase: 4, estimatedSeconds: 10, needsLiveTarget: false, needsModeB: true },
    ];
    const plan = buildAuditPlan({
      profile: 'custom',
      requestedModules: ['12'],
      detection: detection(['typescript']),
      policy,
      implemented: ['12'],
      registry,
    });
    expect(plan.willNotRun[0]?.reasonCode).toBe('mode_b_disabled');
    expect(plan.willNotRun[0]?.howToEnable).toBeTruthy();
    const enabled = buildAuditPlan({
      profile: 'custom',
      requestedModules: ['12'],
      detection: detection(['typescript']),
      policy: { ...policy, modeBEnabled: true },
      implemented: ['12'],
      registry,
    });
    expect(enabled.willRun.map((m) => m.moduleId)).toEqual(['12']);
  });

  it('live-target modules need a verified target', () => {
    const plan = buildAuditPlan({
      profile: 'custom',
      requestedModules: ['08'],
      detection: detection(['typescript']),
      policy,
      implemented: ['08'],
    });
    expect(plan.willNotRun.find((m) => m.moduleId === '08')?.reasonCode).toBe('no_live_target');
    const off = buildAuditPlan({
      profile: 'custom',
      requestedModules: ['08'],
      detection: detection(['typescript']),
      policy: { ...policy, liveScansEnabled: false },
      implemented: ['08'],
    });
    expect(off.willNotRun.find((m) => m.moduleId === '08')?.reasonCode).toBe('live_scans_disabled');
  });

  it('null detection warns and treats modules as applicable', () => {
    const plan = buildAuditPlan({ profile: 'deep', detection: null, policy, implemented: allIds });
    expect(plan.warnings).toContain('Stack detection is pending; applicability not yet known');
    expect(plan.willRun.find((m) => m.moduleId === '15')).toBeDefined();
    expect(plan.stack).toBeNull();
  });

  it('custom profile lists unselected modules as not_selected; built-in profiles do not', () => {
    const custom = buildAuditPlan({ profile: 'custom', requestedModules: ['06'], detection: null, policy });
    expect(custom.willNotRun.filter((m) => m.reasonCode === 'not_selected').length).toBe(20);
    const quick = buildAuditPlan({ profile: 'quick', detection: null, policy });
    expect(quick.willNotRun.some((m) => m.reasonCode === 'not_selected')).toBe(false);
  });

  it('every registry module appears exactly once for a custom plan of all modules', () => {
    const plan = buildAuditPlan({
      profile: 'custom',
      requestedModules: ['06', '08', '15'],
      detection: detection(['python']),
      policy,
      implemented: ['06', '15'],
    });
    const ids = [...plan.willRun, ...plan.willNotRun].map((m) => m.moduleId).sort();
    expect(ids).toEqual(allIds);
  });

  it('ignores unknown custom module ids with a warning', () => {
    const plan = buildAuditPlan({ profile: 'custom', requestedModules: ['99', '06'], detection: null, policy });
    expect(plan.warnings.some((w) => w.includes('99'))).toBe(true);
  });

  it('is deterministic', () => {
    const input = {
      profile: 'standard' as const,
      detection: detection(['javascript', 'python']),
      policy,
      implemented: ['06', '01', '09'],
    };
    expect(buildAuditPlan(input)).toEqual(buildAuditPlan(input));
  });
});
