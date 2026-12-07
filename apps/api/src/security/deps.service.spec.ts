import { NotFoundException } from '@nestjs/common';
import { DepsService, escapeLike } from './deps.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const AID = '55555555-5555-4555-8555-555555555555';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const projectRow = (over: Record<string, unknown> = {}) => ({
  project_id: PID,
  project_name: 'Demo',
  audit_id: AID,
  audit_finished_at: new Date('2026-01-02T00:00:00Z'),
  module_status: 'completed',
  reason_code: null,
  reason: null,
  ...over,
});

const eco = (over: Record<string, unknown> = {}) => ({
  name: 'npm',
  manifests: ['package.json'],
  lockfiles: ['package-lock.json'],
  assessed: true,
  packageCount: 2,
  ...over,
});

// A DB downloaded "now" is fresh; an ancient one is stale (thresholds: 3 and 7 days).
const freshScan = (ecosystems: unknown[]) => ({
  audit_id: AID,
  db_updated_at: new Date(),
  db_downloaded_at: new Date(),
  ecosystems,
});
const staleScan = (ecosystems: unknown[]) => ({
  audit_id: AID,
  db_updated_at: new Date('2020-01-01T00:00:00Z'),
  db_downloaded_at: new Date('2020-01-01T00:00:00Z'),
  ecosystems,
});

const vulnRow = (over: Record<string, unknown> = {}) => ({
  id: '66666666-6666-4666-8666-666666666666',
  audit_id: AID,
  rule_id: 'CVE-0000-0001',
  title: 'pkg-a 1.0.0: fake advisory',
  severity: 'high',
  file_path: 'package-lock.json',
  cwe: [],
  package_ecosystem: 'npm',
  package_name: 'pkg-a',
  installed_version: '1.0.0',
  fixed_version: '1.2.0',
  cvss_score: '7.5',
  ...over,
});

const group = (over: Record<string, unknown> = {}) => ({
  audit_id: AID,
  ecosystem: 'npm',
  relationship: 'direct',
  licenses: ['MIT'],
  n: 2,
  ...over,
});

function setup(o: {
  projects: unknown[];
  scans?: unknown[];
  groups?: unknown[];
  sev?: unknown[];
  vulns?: unknown[];
  artifacts?: unknown[];
}) {
  const query = jest.fn(async (sql: string, _p?: unknown[]) => {
    if (sql.includes('FROM projects p')) return { rows: o.projects };
    if (sql.includes('FROM audit_dependency_scans')) return { rows: o.scans ?? [] };
    if (sql.includes('FROM audit_dependencies')) return { rows: o.groups ?? [] };
    if (sql.includes('FROM audit_findings') && sql.includes('GROUP BY')) return { rows: o.sev ?? [] };
    if (sql.includes('FROM audit_findings')) return { rows: o.vulns ?? [] };
    if (sql.includes('FROM audit_artifacts')) return { rows: o.artifacts ?? [] };
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { svc: new DepsService({ withTenant } as never), query, withTenant };
}

const byId = (p: { checks: { checkId: string }[] }, id: string) =>
  p.checks.find((c) => c.checkId === id) as unknown as { outcome: string; reasonCode: string | null; reason: string | null };

describe('DepsService.dependencies', () => {
  it('no audit yet: every check not_assessed with no_audit_yet and nothing else queried', async () => {
    const m = setup({ projects: [projectRow({ audit_id: null, audit_finished_at: null, module_status: null })] });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(p.auditId).toBeNull();
    expect(p.checks).toHaveLength(4);
    expect(p.checks.every((c) => c.outcome === 'not_assessed' && c.reasonCode === 'no_audit_yet')).toBe(true);
    expect(p.db).toBeNull();
    expect(m.query).toHaveBeenCalledTimes(1);
  });

  it('manifest without lockfile: not_assessed no_lockfile naming the ecosystem, never passed', async () => {
    const m = setup({
      projects: [projectRow({ module_status: 'not_assessed', reason_code: 'no_lockfile', reason: 'pypi has no lockfile' })],
      scans: [
        freshScan([eco(), eco({ name: 'pypi', manifests: ['requirements.txt'], lockfiles: [], assessed: false, reasonCode: 'no_lockfile', packageCount: 0 })]),
      ],
      groups: [group()],
    });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    for (const id of ['lockfiles', 'dependency_inventory']) {
      expect(byId(p, id)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'no_lockfile' });
      expect(byId(p, id).reason).toContain('pypi');
    }
    expect(byId(p, 'known_vulnerabilities').outcome).toBe('not_assessed');
    expect(p.ecosystems.find((e) => e.name === 'pypi')).toMatchObject({ assessed: false, reasonCode: 'no_lockfile' });
  });

  it('zero vulnerabilities: passed, but a stale database is annotated with vuln_db_stale', async () => {
    const m = setup({ projects: [projectRow()], scans: [staleScan([eco()])], groups: [group()] });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(byId(p, 'known_vulnerabilities')).toMatchObject({ outcome: 'passed', reasonCode: 'vuln_db_stale' });
    expect(p.db?.level).toBe('stale');
    expect(byId(p, 'lockfiles').outcome).toBe('passed');
  });

  it('zero vulnerabilities with a fresh database: passed without annotation', async () => {
    const m = setup({ projects: [projectRow()], scans: [freshScan([eco()])], groups: [group()] });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(byId(p, 'known_vulnerabilities')).toMatchObject({ outcome: 'passed', reasonCode: null, reason: null });
    expect(p.db?.level).toBe('fresh');
  });

  it('findings: failed, counts from the aggregate, upgrade plan built from package fields', async () => {
    const m = setup({
      projects: [projectRow()],
      scans: [freshScan([eco()])],
      groups: [group()],
      sev: [{ audit_id: AID, severity: 'high', n: 2 }],
      vulns: [
        vulnRow(),
        vulnRow({ id: '77777777-7777-4777-8777-777777777777', rule_id: 'CVE-0000-0002', fixed_version: '1.5.0' }),
      ],
    });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(byId(p, 'known_vulnerabilities').outcome).toBe('failed');
    expect(p.vulnerabilities.total).toBe(2);
    expect(p.vulnerabilities.bySeverity.high).toBe(2);
    expect(p.vulnerabilities.items[0]).toMatchObject({ advisoryId: 'CVE-0000-0001', cvssScore: 7.5, name: 'pkg-a' });
    expect(p.upgradePlan).toHaveLength(1);
    expect(p.upgradePlan[0]).toMatchObject({ name: 'pkg-a', recommendedVersion: '1.5.0', fixesCount: 2 });
  });

  it('caps listed items at 500 while the total stays true', async () => {
    const many = Array.from({ length: 600 }, (_, i) =>
      vulnRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, package_name: `p${i}` }),
    );
    const m = setup({ projects: [projectRow()], scans: [freshScan([eco()])], groups: [group()], sev: [{ audit_id: AID, severity: 'high', n: 600 }], vulns: many });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(p.vulnerabilities.items).toHaveLength(500);
    expect(p.vulnerabilities.total).toBe(600);
  });

  it('inventory, licenses and sbom availability', async () => {
    const m = setup({
      projects: [projectRow()],
      scans: [freshScan([eco()])],
      groups: [group(), group({ relationship: 'indirect', licenses: ['GPL-3.0-only'], n: 1 })],
      artifacts: [{ audit_id: AID, size_bytes: '1234', sha256_hex: 'a'.repeat(64) }],
    });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(p.inventory).toEqual({ total: 3, direct: 2, byEcosystem: { npm: 3 } });
    expect(p.licenses.copyleftCount).toBe(1);
    expect(p.sbom).toEqual({ available: true, sizeBytes: 1234, sha256: 'a'.repeat(64) });
  });

  it('module error maps to error on every check', async () => {
    const m = setup({ projects: [projectRow({ module_status: 'error', reason_code: 'vuln_db_missing', reason: 'Vulnerability database not downloaded' })] });
    const p = (await m.svc.dependencies(user)).projects[0]!;
    expect(p.checks.every((c) => c.outcome === 'error' && c.reasonCode === 'vuln_db_missing')).toBe(true);
  });

  it('always reads through withTenant with the caller identity and bound parameters', async () => {
    const m = setup({ projects: [projectRow()] });
    await m.svc.dependencies(user, PID);
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    for (const c of m.query.mock.calls) expect(String(c[0])).not.toContain(PID);
    expect(m.query.mock.calls[0]![1]![0]).toBe(PID);
  });

  it('404 when a specific project is not visible', async () => {
    const m = setup({ projects: [] });
    await expect(m.svc.dependencies(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DepsService.list', () => {
  function listSetup(visible: boolean) {
    const query = jest.fn(async (sql: string, _p?: unknown[]) => {
      if (sql.includes('FROM audits a')) return { rows: visible ? [{ id: AID }] : [] };
      if (sql.includes('count(*)')) return { rows: [{ n: 1 }] };
      return { rows: [{ ecosystem: 'npm', name: 'left-pad', version: '1.3.0', relationship: 'direct', licenses: null, file_path: 'package-lock.json' }] };
    });
    const withTenant = jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
    return { svc: new DepsService({ withTenant } as never), query };
  }

  it('returns packages and total; q is a bound, escaped parameter', async () => {
    const m = listSetup(true);
    const res = await m.svc.list(user, AID, { limit: 10, offset: 0, q: '100%_x\\' });
    expect(res).toEqual({
      total: 1,
      packages: [{ ecosystem: 'npm', name: 'left-pad', version: '1.3.0', relationship: 'direct', licenses: [], file: 'package-lock.json' }],
    });
    const listCall = m.query.mock.calls.find((c) => String(c[0]).includes('LIMIT'))!;
    expect(listCall[1]).toEqual([AID, '%100\\%\\_x\\\\%', 10, 0]);
    expect(String(listCall[0])).not.toContain('100');
  });

  it('no q: pattern parameter is null', async () => {
    const m = listSetup(true);
    await m.svc.list(user, AID, { limit: 10, offset: 5 });
    const listCall = m.query.mock.calls.find((c) => String(c[0]).includes('LIMIT'))!;
    expect(listCall[1]).toEqual([AID, null, 10, 5]);
  });

  it('404 for an audit that is not visible', async () => {
    await expect(listSetup(false).svc.list(user, AID, { limit: 10, offset: 0 })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('escapeLike', () => {
  it('escapes backslash, percent and underscore only', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    expect(escapeLike('plain-name')).toBe('plain-name');
  });
});

describe('DepsService.dependencies: per-audit counts and cap', () => {
  it('a project with only low vulnerabilities is failed even when the list is full of another audit', async () => {
    const AID_B = '55555555-5555-4555-8555-555555555599';
    const many = Array.from({ length: 600 }, (_, i) =>
      vulnRow({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, audit_id: AID_B, package_name: `p${i}` }),
    );
    const m = setup({
      projects: [projectRow(), projectRow({ project_id: '33333333-3333-4333-8333-333333333399', project_name: 'Big', audit_id: AID_B })],
      scans: [freshScan([eco()]), { ...freshScan([eco()]), audit_id: AID_B }],
      groups: [group(), { ...group(), audit_id: AID_B }],
      sev: [
        { audit_id: AID, severity: 'low', n: 1 },
        { audit_id: AID_B, severity: 'high', n: 600 },
      ],
      vulns: many,
    });
    const res = await m.svc.dependencies(user);
    const a = res.projects.find((p) => p.projectName === 'Demo')!;
    expect(a.vulnerabilities.total).toBe(1);
    expect(byId(a, 'known_vulnerabilities').outcome).toBe('failed');
    const sql = m.query.mock.calls.map((c) => String(c[0])).find((s) => s.includes('row_number()'))!;
    expect(sql).toContain('PARTITION BY f.audit_id');
  });
});
