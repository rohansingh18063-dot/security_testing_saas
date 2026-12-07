import type { FindingDto } from '@audit/shared';
import { deriveModuleCheck, groupAppsec, groupInfra, infraKindOf, APPSEC_SPEC, INFRA_SPEC } from './security-modules.mapper';

const f = (over: Partial<FindingDto> = {}): FindingDto => ({
  id: '66666666-6666-4666-8666-666666666666',
  auditId: '55555555-5555-4555-8555-555555555555',
  moduleId: '01',
  ruleId: 'r',
  title: 't',
  severity: 'high',
  confidence: 'likely',
  filePath: 'src/a.ts',
  line: 1,
  evidenceMasked: null,
  cwe: [],
  detectedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('groupAppsec', () => {
  it('groups by OWASP category, counts each finding once, orders OWASP, raw CWE, none', () => {
    const groups = groupAppsec([
      f({ cwe: [] }),
      f({ cwe: ['CWE-79'] }),
      f({ cwe: ['CWE-89'] }),
      f({ cwe: ['CWE-99999'] }),
      f({ cwe: ['CWE-22'] }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(['A01', 'A03', 'cwe-99999', 'none']);
    expect(groups.find((g) => g.key === 'A03')).toMatchObject({ count: 2, label: 'A03:2021 Injection' });
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(5);
  });

  it('unmapped CWE keeps the raw label', () => {
    expect(groupAppsec([f({ cwe: ['CWE-99999'] })])[0]!.label).toContain('CWE-99999');
  });
});

describe('infraKindOf', () => {
  it.each([
    ['Dockerfile', 'Dockerfile'],
    ['services/api/Dockerfile.prod', 'Dockerfile'],
    ['build/app.dockerfile', 'Dockerfile'],
    ['docker-compose.yml', 'Docker Compose'],
    ['compose.override.yaml', 'Docker Compose'],
    ['infra/main.tf', 'Terraform'],
    ['infra/prod.tfvars', 'Terraform'],
    ['.github/workflows/ci.yml', 'CI'],
    ['.gitlab-ci.yml', 'CI'],
    ['k8s/deploy.yaml', 'Kubernetes'],
    ['README.md', 'Other'],
  ])('%s -> %s', (path, kind) => {
    expect(infraKindOf(path)).toBe(kind);
  });

  it('null path and Windows separators', () => {
    expect(infraKindOf(null)).toBe('Other');
    expect(infraKindOf('.github\\workflows\\ci.yml')).toBe('CI');
  });
});

describe('groupInfra', () => {
  it('orders by the fixed kind order and omits empty kinds', () => {
    const g = groupInfra([f({ filePath: 'a.tf' }), f({ filePath: 'Dockerfile' }), f({ filePath: 'b.tf' })]);
    expect(g).toEqual([
      { key: 'Dockerfile', label: 'Dockerfile', count: 1 },
      { key: 'Terraform', label: 'Terraform', count: 2 },
    ]);
  });
});

describe('deriveModuleCheck', () => {
  const mod = (module_status: string, reason_code: string | null = null, reason: string | null = null) => ({
    module_status,
    reason_code,
    reason,
  });

  it('completed: passed with zero findings, failed otherwise', () => {
    expect(deriveModuleCheck(APPSEC_SPEC, mod('completed'), 0)).toMatchObject({ checkId: 'appsec_static_rules', outcome: 'passed' });
    expect(deriveModuleCheck(INFRA_SPEC, mod('completed'), 2)).toMatchObject({ checkId: 'infra_misconfig', outcome: 'failed' });
  });

  it('error and not_applicable keep their own outcome and reason', () => {
    expect(deriveModuleCheck(APPSEC_SPEC, mod('not_applicable', 'no_code', 'No JS/TS/Python files'), 0)).toMatchObject({
      outcome: 'not_applicable',
      reasonCode: 'no_code',
    });
    expect(deriveModuleCheck(INFRA_SPEC, mod('error', 'scanner_failed', 'x'), 0).outcome).toBe('error');
  });

  it.each(['not_assessed', 'skipped', 'cancelled', 'pending', 'running'])('%s is never reported as clean', (s) => {
    const c = deriveModuleCheck(APPSEC_SPEC, mod(s), 0);
    expect(c.outcome).toBe('not_assessed');
    expect(c.reason).toBeTruthy();
  });
});
