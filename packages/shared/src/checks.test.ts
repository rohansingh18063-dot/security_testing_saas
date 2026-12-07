import { describe, expect, it } from 'vitest';
import { MODULE_CHECKS, genericCheckId, plannedChecksFor } from './checks.js';

describe('MODULE_CHECKS', () => {
  it('declares the contract checks with the right mandatory flags', () => {
    const flags = (id: string) =>
      Object.fromEntries(MODULE_CHECKS[id]!.map((k) => [k.checkId, k.mandatory]));
    expect(flags('06')).toEqual({ secrets_in_files: true, secrets_in_git_history: false });
    expect(flags('05')).toEqual({
      lockfiles: true,
      dependency_inventory: true,
      known_vulnerabilities: true,
      licenses: false,
    });
    expect(flags('01')).toEqual({ appsec_static_rules: true });
    expect(flags('13')).toEqual({ infra_misconfig: true });
    expect(flags('09')).toEqual({ quality_circular_deps: false, quality_metrics: true });
    expect(flags('10')).toEqual({ arch_graph: true });
    expect(flags('03')).toEqual({ api_inventory: true });
    expect(flags('04')).toEqual({ db_schema_extract: false });
  });

  it('declares the Phase 3-7 module checks with the right mandatory flags', () => {
    const flags = (id: string) =>
      Object.fromEntries(MODULE_CHECKS[id]!.map((k) => [k.checkId, k.mandatory]));
    expect(flags('02')).toEqual({ authz_static_rules: true });
    expect(flags('11')).toEqual({ errors_logging_static_rules: true });
    expect(flags('19')).toEqual({ reliability_static_rules: true });
    expect(flags('20')).toEqual({ ai_security_static_rules: true });
    expect(flags('12')).toEqual({
      test_inventory: true,
      test_quality_static: true,
      test_coverage_import: false,
      tests_executed: false,
      tests_pass: false,
      coverage_measured: false,
    });
    expect(flags('07')).toEqual({ runtime_lighthouse: false, runtime_zap_baseline: false });
    expect(flags('08')).toEqual({ load_k6: false });
    expect(flags('15')).toEqual({ frontend_axe_live: false });
    expect(flags('14')).toEqual({ business_logic_hypotheses: false });
    expect(Object.values(flags('17')).some(Boolean)).toBe(false);
    expect(Object.values(flags('18')).some(Boolean)).toBe(false);
    // Module 21 plans no checks of its own (derived), and must not fall back to a generic mandatory check.
    expect(MODULE_CHECKS['21']).toEqual([]);
    expect(plannedChecksFor(['21'])).toEqual([]);
  });

  it('every check carries its own module id and unique ids', () => {
    const ids = new Set<string>();
    for (const [mod, list] of Object.entries(MODULE_CHECKS)) {
      for (const k of list) {
        expect(k.moduleId).toBe(mod);
        expect(ids.has(`${mod}/${k.checkId}`)).toBe(false);
        ids.add(`${mod}/${k.checkId}`);
      }
    }
  });
});

describe('plannedChecksFor', () => {
  it('returns checks in input order and de-duplicates modules', () => {
    const out = plannedChecksFor(['05', '06', '05']);
    expect(out.map((k) => k.checkId)).toEqual([
      'lockfiles',
      'dependency_inventory',
      'known_vulnerabilities',
      'licenses',
      'secrets_in_files',
      'secrets_in_git_history',
    ]);
  });

  it('gives an unknown module one generic mandatory check', () => {
    const out = plannedChecksFor(['99']);
    expect(out).toEqual([{ moduleId: '99', checkId: genericCheckId('99'), name: 'Module 99', mandatory: true }]);
    expect(genericCheckId('99')).toBe('99_module');
  });

  it('returns copies, so callers cannot mutate the table', () => {
    plannedChecksFor(['06'])[0]!.mandatory = false;
    expect(MODULE_CHECKS['06']![0]!.mandatory).toBe(true);
  });

  it('returns an empty list for no modules', () => {
    expect(plannedChecksFor([])).toEqual([]);
  });
});
