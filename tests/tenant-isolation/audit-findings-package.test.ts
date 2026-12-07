import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, migratorPool, runAs, seedOrg, type SeededOrg } from './setup/db';

/**
 * Sprint 5 (migration 0009): package columns on audit_findings, the widened dedupe index,
 * module '05' vs the Secrets mask CHECK, and cross-tenant behaviour of audit_dependencies,
 * audit_dependency_scans and audit_artifacts. All values are fake. Every assertion runs as
 * audit_app inside a rolled-back transaction.
 */

let A: SeededOrg;
let B: SeededOrg;
/** Committed audits with no dependency rows yet (the seeded audit already has a scan and an SBOM row). */
let freshA: string;
let freshB: string;

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

/** Creates and commits an extra queued audit for an org (as audit_migrator, with the tenant GUCs set). */
async function newAudit(org: SeededOrg): Promise<string> {
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [org.orgId, org.userId]);
    const res = await client.query(
      `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan)
       values ($1, $2, $3, $4, 'quick', 'queued', '{}'::jsonb) returning id`,
      [org.orgId, org.projectId, org.snapshotId, org.userId],
    );
    await client.query('COMMIT');
    return res.rows[0].id as string;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  A = await seedOrg('pa');
  B = await seedOrg('pb');
  freshA = await newAudit(A);
  freshB = await newAudit(B);
});
afterAll(closePools);

/** $1 org, $2 audit, $3 rule, $4 package name, $5 installed version, $6 title, $7 module. */
const FINDING_COLS = `org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, description, severity, confidence,
  file_path, line, package_ecosystem, package_name, installed_version, fixed_version, advisory_ids, cvss_score`;
const finding = (n: number) =>
  `($1, $2, $7, 'trivy', 'iso', $3, $6, 'fake advisory text', 'high', 'confirmed',
    'package-lock.json', null, 'npm', $${n}, $${n + 1}, '2.0.0', '{GHSA-fake-0000-0000}', 7.5)`;

describe('audit_findings package columns', () => {
  it('a module 05 finding stores and returns the package fields', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}
       returning package_ecosystem, package_name, installed_version, fixed_version, advisory_ids, cvss_score::float8 as cvss`,
      [A.orgId, A.auditId, 'CVE-0000-0001', 'left-pad-fake', '1.0.0', 'left-pad-fake 1.0.0: fake issue', '05'],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rows[0]).toMatchObject({
      package_ecosystem: 'npm',
      package_name: 'left-pad-fake',
      installed_version: '1.0.0',
      fixed_version: '2.0.0',
      advisory_ids: ['GHSA-fake-0000-0000'],
      cvss: 7.5,
    });
  });

  it('a finding without package fields still inserts (defaults: NULLs and an empty advisory_ids array)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       values ($1, $2, '06', 'gitleaks', 'iso', 'iso-nopkg', 't', 'low', 'likely', 'x.env', 3, '************')
       returning package_name, advisory_ids`,
      [A.orgId, A.auditId],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rows[0]).toEqual({ package_name: null, advisory_ids: [] });
  });
});

describe('dedupe index with packages (ON CONFLICT DO NOTHING, no conflict target)', () => {
  it('the same CVE on two different packages in the same lockfile: BOTH rows insert', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}, ${finding(8)} on conflict do nothing`,
      [A.orgId, A.auditId, 'CVE-0000-0002', 'pkg-one', '1.0.0', 'shared cve title', '05', 'pkg-two', '1.0.0'],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(2);
  });

  it('the same CVE and package at two installed versions in one lockfile: BOTH rows insert', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}, ${finding(8)} on conflict do nothing`,
      [A.orgId, A.auditId, 'CVE-0000-0003', 'pkg-one', '1.0.0', 'two versions', '05', 'pkg-one', '1.1.0'],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(2);
  });

  it('an exact duplicate (same CVE, package, version, file) is ignored by ON CONFLICT DO NOTHING', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}, ${finding(8)} on conflict do nothing`,
      [A.orgId, A.auditId, 'CVE-0000-0004', 'pkg-one', '1.0.0', 'dup', '05', 'pkg-one', '1.0.0'],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('an exact duplicate without ON CONFLICT raises a unique violation', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}, ${finding(8)}`,
      [A.orgId, A.auditId, 'CVE-0000-0005', 'pkg-one', '1.0.0', 'dup', '05', 'pkg-one', '1.0.0'],
    );
    expect(out.error?.code).toBe(UNIQUE_VIOLATION);
  });
});

describe('Secrets mask CHECK does not apply to module 05 (and still applies to 06)', () => {
  // 150 characters, spaces between words, several 25-character words: would trip a "24+ token-like run" rule.
  const WORD25 = 'abcdefghijklmnopqrstuvwxy'; // 25 chars
  const LONG_TITLE = `pkg 1.0.0: ${WORD25} ${WORD25} improper handling of ${WORD25} in parser ${WORD25} allows denial of service`.slice(0, 150);

  it('the long-title fixture is 150 characters and contains a 25-character word', () => {
    expect(LONG_TITLE.length).toBe(150);
    expect(LONG_TITLE).toContain(WORD25);
  });

  it('module 05: long advisory title with 25-char words and NULL evidence is accepted', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}`,
      [A.orgId, A.auditId, 'CVE-0000-0006', 'pkg-long', '1.0.0', LONG_TITLE, '05'],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('module 05: a long description with 25-char words is accepted', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, description, severity, confidence, file_path, package_name, installed_version)
       values ($1, $2, '05', 'trivy', 'iso', 'CVE-0000-0007', 't', $3, 'low', 'confirmed', 'package-lock.json', 'p', '1.0.0')`,
      [A.orgId, A.auditId, `${WORD25} `.repeat(30)],
    );
    expect(out.error, out.error?.message).toBeUndefined();
  });

  it('module 06: the same long title is still rejected with 23514 (mask rules unchanged)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       values ($1, $2, '06', 'gitleaks', 'iso', 'iso-long-title', $3, 'high', 'likely', 'a.env', 1, '************')`,
      [A.orgId, A.auditId, `Key ${WORD25} found`],
    );
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('module 06: unmasked evidence is still rejected with 23514', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       values ($1, $2, '06', 'gitleaks', 'iso', 'iso-unmasked', 't', 'high', 'likely', 'a.env', 1, 'AKIAFAKEFAKEFAKE1234')`,
      [A.orgId, A.auditId],
    );
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });
});

describe('audit_dependencies / audit_artifacts / audit_dependency_scans: CHECK constraints and own-org inserts', () => {
  const dep = (relationship: string) =>
    runAs(
      A.orgId,
      A.userId,
      `insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, file_path)
       values ($1, $2, 'npm', 'iso-pkg', '1.0.0', $3, 'package-lock.json')`,
      [A.orgId, freshA, relationship],
    );
  const art = (kind: string, size: number, shaHexRepeat: number) =>
    runAs(
      A.orgId,
      A.userId,
      `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
       values ($1, $2, $3, 'tenants/iso/sbom.cdx.json', $4, decode(repeat('ab', $5::int), 'hex'))`,
      [A.orgId, freshA, kind, size, shaHexRepeat],
    );

  it('control: own org can insert a dependency on its own audit', async () => {
    const out = await dep('direct');
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('a dependency with an unknown relationship is rejected (23514)', async () => {
    expect((await dep('sideways')).error?.code).toBe(CHECK_VIOLATION);
  });

  it('control: own org can register an SBOM artifact on a fresh audit', async () => {
    const out = await art('sbom_cyclonedx', 1024, 32);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('artifact size above 52428800 bytes is rejected (23514); the limit itself is accepted', async () => {
    expect((await art('sbom_cyclonedx', 52428801, 32)).error?.code).toBe(CHECK_VIOLATION);
    expect((await art('sbom_cyclonedx', 52428800, 32)).error, 'limit value').toBeUndefined();
  });

  it('negative artifact size is rejected (23514)', async () => {
    expect((await art('sbom_cyclonedx', -1, 32)).error?.code).toBe(CHECK_VIOLATION);
  });

  it('a sha256 that is not 32 bytes is rejected (23514)', async () => {
    expect((await art('sbom_cyclonedx', 10, 31)).error?.code).toBe(CHECK_VIOLATION);
    expect((await art('sbom_cyclonedx', 10, 33)).error?.code).toBe(CHECK_VIOLATION);
  });

  it('an unknown artifact kind is rejected (23514)', async () => {
    expect((await art('screenshot', 10, 32)).error?.code).toBe(CHECK_VIOLATION);
  });

  it('a second SBOM for the same audit is a unique violation; ON CONFLICT DO NOTHING ignores it', async () => {
    // The seeded audit already has an SBOM row.
    const sql = `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
                 values ($1, $2, 'sbom_cyclonedx', 'tenants/iso/other.cdx.json', 10, decode(repeat('cd', 32), 'hex'))`;
    const dup = await runAs(A.orgId, A.userId, sql, [A.orgId, A.auditId]);
    expect(dup.error?.code).toBe(UNIQUE_VIOLATION);
    const ignored = await runAs(A.orgId, A.userId, `${sql} on conflict (audit_id, kind) do nothing`, [A.orgId, A.auditId]);
    expect(ignored.error, ignored.error?.message).toBeUndefined();
    expect(ignored.rowCount).toBe(0);
  });

  it('control: own org can insert a scan context on a fresh audit; a second one is ignored', async () => {
    const sql = `insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, ecosystems)
                 values ($1, $2, 'trivy', 'iso', '[]'::jsonb)`;
    const ok = await runAs(A.orgId, A.userId, sql, [freshA, A.orgId]);
    expect(ok.error, ok.error?.message).toBeUndefined();
    const dup = await runAs(A.orgId, A.userId, sql, [A.auditId, A.orgId]); // seeded audit already has one
    expect(dup.error?.code).toBe(UNIQUE_VIOLATION);
    const ignored = await runAs(A.orgId, A.userId, `${sql} on conflict (audit_id) do nothing`, [A.auditId, A.orgId]);
    expect(ignored.rowCount).toBe(0);
  });

  it('the scan context keeps the vulnerability DB dates and the ecosystem coverage', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      'select scanner, db_version, ecosystems from audit_dependency_scans where audit_id = $1',
      [A.auditId],
    );
    expect(out.rowCount).toBe(1);
    expect(out.rows[0].scanner).toBe('trivy');
    expect(out.rows[0].db_version).toBe(2);
    expect(Array.isArray(out.rows[0].ecosystems)).toBe(true);
  });
});

describe('cross-tenant: dependencies, scans and artifacts', () => {
  it("org B cannot read org A's dependencies, scan context or SBOM reference (by id, by audit, full scan)", async () => {
    const dBy = await runAs(B.orgId, B.userId, 'select * from audit_dependencies where id = $1 or audit_id = $2', [A.dependencyId, A.auditId]);
    expect(dBy.rowCount).toBe(0);
    const aBy = await runAs(B.orgId, B.userId, 'select * from audit_artifacts where id = $1 or audit_id = $2', [A.artifactId, A.auditId]);
    expect(aBy.rowCount).toBe(0);
    const sBy = await runAs(B.orgId, B.userId, 'select * from audit_dependency_scans where audit_id = $1', [A.auditId]);
    expect(sBy.rowCount).toBe(0);
    for (const t of ['audit_dependencies', 'audit_artifacts', 'audit_dependency_scans']) {
      const all = await runAs(B.orgId, B.userId, `select org_id from ${t}`);
      expect(all.rows.some((r) => r.org_id === A.orgId), `${t} leaked org A rows`).toBe(false);
    }
  });

  it("org B cannot read org A's package-bearing findings", async () => {
    const out = await runAs(B.orgId, B.userId, 'select package_name from audit_findings where audit_id = $1', [A.auditId]);
    expect(out.rowCount).toBe(0);
  });

  it('control: org A reads its own dependency, scan and artifact rows', async () => {
    const d = await runAs(A.orgId, A.userId, 'select id from audit_dependencies where id = $1', [A.dependencyId]);
    expect(d.rowCount).toBe(1);
    const a = await runAs(A.orgId, A.userId, 'select object_key from audit_artifacts where id = $1', [A.artifactId]);
    expect(a.rowCount).toBe(1);
    expect(String(a.rows[0].object_key)).toContain(A.orgId);
    const s = await runAs(A.orgId, A.userId, 'select 1 from audit_dependency_scans where audit_id = $1', [A.auditId]);
    expect(s.rowCount).toBe(1);
  });

  describe("org B cannot insert rows labelled as org A (WITH CHECK)", () => {
    it('audit_dependencies', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, file_path)
         values ($1, $2, 'npm', 'x', '1', 'direct', 'package-lock.json')`,
        [A.orgId, A.auditId],
      );
      expect(out.error !== undefined || out.rowCount === 0).toBe(true);
    });
    it('audit_artifacts', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
         values ($1, $2, 'sbom_cyclonedx', 'k', 1, decode(repeat('ab', 32), 'hex'))`,
        [A.orgId, freshA],
      );
      expect(out.error !== undefined || out.rowCount === 0).toBe(true);
    });
    it('audit_dependency_scans', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, ecosystems) values ($1, $2, 'trivy', 'x', '[]'::jsonb)`,
        [freshA, A.orgId],
      );
      expect(out.error !== undefined || out.rowCount === 0).toBe(true);
    });
  });

  /**
   * FKs are checked as the table owner (RLS bypassed), so a row labelled org B may still
   * REFERENCE org A's audit. The BEFORE INSERT parent triggers must close this.
   */
  describe("org B cannot attach rows (labelled org B) to org A's audit (parent trigger)", () => {
    it('audit_dependencies', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, file_path)
         values ($1, $2, 'npm', 'x', '1', 'direct', 'package-lock.json')`,
        [B.orgId, freshA],
      );
      expect(out.error, 'expected the parent trigger to raise').toBeDefined();
    });
    it('audit_artifacts', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
         values ($1, $2, 'sbom_cyclonedx', 'k', 1, decode(repeat('ab', 32), 'hex'))`,
        [B.orgId, freshA],
      );
      expect(out.error, 'expected the parent trigger to raise').toBeDefined();
    });
    it('audit_dependency_scans', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, ecosystems) values ($1, $2, 'trivy', 'x', '[]'::jsonb)`,
        [freshA, B.orgId],
      );
      expect(out.error, 'expected the parent trigger to raise').toBeDefined();
    });
    it('audit_findings with package fields (module 05)', async () => {
      const out = await runAs(
        B.orgId,
        B.userId,
        `insert into audit_findings (${FINDING_COLS}) values ${finding(4)}`,
        [B.orgId, A.auditId, 'CVE-0000-0009', 'p', '1.0.0', 't', '05'],
      );
      expect(out.error, 'expected the parent trigger to raise').toBeDefined();
    });
  });

  it('controls: org B can insert all three kinds on its own fresh audit', async () => {
    const d = await runAs(
      B.orgId,
      B.userId,
      `insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, file_path)
       values ($1, $2, 'pypi', 'requests', '2.0.0', 'indirect', 'requirements.txt')`,
      [B.orgId, freshB],
    );
    expect(d.error, d.error?.message).toBeUndefined();
    const a = await runAs(
      B.orgId,
      B.userId,
      `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
       values ($1, $2, 'sbom_cyclonedx', 'k', 1, decode(repeat('ab', 32), 'hex'))`,
      [B.orgId, freshB],
    );
    expect(a.error, a.error?.message).toBeUndefined();
    const s = await runAs(
      B.orgId,
      B.userId,
      `insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, ecosystems) values ($1, $2, 'trivy', 'x', '[]'::jsonb)`,
      [freshB, B.orgId],
    );
    expect(s.error, s.error?.message).toBeUndefined();
  });
});

describe('append-only, even for the own org', () => {
  it.each([
    ['audit_dependencies', "update audit_dependencies set name = 'tampered' where id = $1", 'delete from audit_dependencies where id = $1', 'dependencyId'],
    ['audit_artifacts', "update audit_artifacts set object_key = 'tenants/other/x' where id = $1", 'delete from audit_artifacts where id = $1', 'artifactId'],
  ] as const)('%s: UPDATE and DELETE are denied', async (_t, upd, del, idKey) => {
    const u = await runAs(A.orgId, A.userId, upd, [A[idKey]]);
    expect(u.error).toBeDefined();
    const d = await runAs(A.orgId, A.userId, del, [A[idKey]]);
    expect(d.error).toBeDefined();
  });

  it('audit_dependency_scans: UPDATE and DELETE are denied', async () => {
    const u = await runAs(A.orgId, A.userId, "update audit_dependency_scans set scanner = 'tampered' where audit_id = $1", [A.auditId]);
    expect(u.error).toBeDefined();
    const d = await runAs(A.orgId, A.userId, 'delete from audit_dependency_scans where audit_id = $1', [A.auditId]);
    expect(d.error).toBeDefined();
  });
});
