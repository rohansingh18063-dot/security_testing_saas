import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, runAs, seedOrg, type SeededOrg } from './setup/db';

/**
 * Sprint 4, layer (c) of "no secret value is ever stored": the DB CHECK constraint
 * audit_findings_secret_masked, plus the same-org parent trigger and isolation by id.
 * All values below are obviously fake. Every statement runs as audit_app and is rolled back.
 */

let A: SeededOrg;
let B: SeededOrg;

beforeAll(async () => {
  A = await seedOrg('fa');
  B = await seedOrg('fb');
});
afterAll(closePools);

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

/** Builds an INSERT for org A's audit; $1 org, $2 audit, $3 module, $4 rule, $5 title, $6 evidence, $7 description. */
const INSERT =
  `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, description, severity, confidence, file_path, line, evidence_masked)
   values ($1, $2, $3, 'gitleaks', 'iso', $4, $5, $7, 'high', 'likely', 'src/app.env', 10, $6)`;

function insertA(opts: { module?: string; rule?: string; title?: string; evidence: string | null; description?: string | null }) {
  return runAs(A.orgId, A.userId, INSERT, [
    A.orgId,
    A.auditId,
    opts.module ?? '06',
    opts.rule ?? 'aws-access-token',
    opts.title ?? 'AWS access key in file',
    opts.evidence,
    opts.description ?? null,
  ]);
}

// Fake, token-looking strings (not real credentials).
const FAKE_TOKEN = 'AKIAFAKEFAKEFAKE1234';
const FAKE_LONG = 'zZ9fakefakefakefakefake1'; // 24 chars, letters + digit

describe('module 06: unmasked evidence is rejected with SQLSTATE 23514', () => {
  it('(a) a realistic fake token as evidence_masked', async () => {
    const out = await insertA({ evidence: FAKE_TOKEN });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it("(b) 'AKIA************' followed by 4 extra characters", async () => {
    const out = await insertA({ evidence: 'AKIA************' + 'ab12' });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('(c) a masked value with a 13th star', async () => {
    const out = await insertA({ evidence: 'AKIA' + '*'.repeat(13) });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('(d) a title containing a 24-character token-like string', async () => {
    const out = await insertA({ evidence: '************', title: `Key ${FAKE_LONG} found` });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('a description containing a 24-character token-like string', async () => {
    const out = await insertA({ evidence: '************', description: `value ${FAKE_LONG}` });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('a prefix longer than 4 characters before the stars', async () => {
    const out = await insertA({ evidence: 'AKIAA************' });
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });

  it('NULL evidence for module 06 (the mask is mandatory)', async () => {
    const out = await insertA({ evidence: null });
    // A NULL regex match makes the CHECK expression NULL, which would PASS; so the
    // constraint must handle NULL explicitly. If this fails, add "evidence_masked IS NOT NULL".
    expect(out.error?.code).toBe(CHECK_VIOLATION);
  });
});

describe('module 06: correctly masked evidence is accepted', () => {
  it("'AKIA************' succeeds", async () => {
    const out = await insertA({ evidence: 'AKIA************' });
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it("a bare '************' succeeds", async () => {
    const out = await insertA({ evidence: '************' });
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });
});

describe('other modules are not subject to the mask rule', () => {
  it("module '01' accepts free-text evidence and a long identifier in the title", async () => {
    const out = await insertA({
      module: '01',
      rule: 'iso-other-module',
      title: `Dependency ${FAKE_LONG} outdated`,
      evidence: 'some unmasked code excerpt',
    });
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });
});

describe('idempotent inserts (unique audit, module, scanner, rule, path, line)', () => {
  it('a duplicate row is rejected, or ignored by ON CONFLICT DO NOTHING', async () => {
    // Same transaction: insert, then insert again. The seeded row already uses ('aws-access-token', path, 1).
    const seeded = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       select org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked
         from audit_findings where id = $1`,
      [A.findingId],
    );
    expect(seeded.error?.code).toBe(UNIQUE_VIOLATION);

    const ignored = await runAs(
      A.orgId,
      A.userId,
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       select org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked
         from audit_findings where id = $1
       on conflict do nothing`,
      [A.findingId],
    );
    expect(ignored.error, ignored.error?.message).toBeUndefined();
    expect(ignored.rowCount).toBe(0);
  });

  it('a duplicate with NULL file_path and line is also treated as a duplicate', async () => {
    const sql = `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, evidence_masked)
                 values ($1, $2, '06', 'gitleaks', 'iso', 'iso-null-key', 't', 'low', 'likely', '************')
                 on conflict do nothing`;
    // Two inserts in one statement list would need a transaction helper; use a single multi-row insert.
    const out = await runAs(
      A.orgId,
      A.userId,
      sql.replace(
        "values ($1, $2, '06', 'gitleaks', 'iso', 'iso-null-key', 't', 'low', 'likely', '************')",
        "values ($1, $2, '06', 'gitleaks', 'iso', 'iso-null-key', 't', 'low', 'likely', '************'), ($1, $2, '06', 'gitleaks', 'iso', 'iso-null-key', 't', 'low', 'likely', '************')",
      ),
      [A.orgId, A.auditId],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    // Only one row lands when NULLs are treated as equal (NULLS NOT DISTINCT or coalesce index).
    expect(out.rowCount).toBe(1);
  });
});

describe('cross-tenant', () => {
  it('control: org A reads its own finding by id', async () => {
    const out = await runAs(A.orgId, A.userId, 'select id from audit_findings where id = $1', [A.findingId]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it("org B cannot read org A's findings (by id, by audit, or in a full scan)", async () => {
    const byId = await runAs(B.orgId, B.userId, 'select * from audit_findings where id = $1', [A.findingId]);
    expect(byId.rowCount).toBe(0);
    const byAudit = await runAs(B.orgId, B.userId, 'select * from audit_findings where audit_id = $1', [A.auditId]);
    expect(byAudit.rowCount).toBe(0);
    const all = await runAs(B.orgId, B.userId, 'select org_id from audit_findings');
    expect(all.rows.some((r) => r.org_id === A.orgId)).toBe(false);
  });

  it('org B cannot insert a finding labelled as org A (WITH CHECK)', async () => {
    const out = await runAs(B.orgId, B.userId, INSERT, [A.orgId, A.auditId, '06', 'iso-x', 't', '************', null]);
    expect(out.error !== undefined || out.rowCount === 0).toBe(true);
  });

  /**
   * FKs are checked as the table owner (RLS bypassed), so a row labelled org B may still
   * REFERENCE org A's audit. The BEFORE INSERT trigger audit_findings_check_parent must close this.
   */
  it("org B cannot attach a finding (org B) to org A's audit (parent trigger)", async () => {
    const out = await runAs(B.orgId, B.userId, INSERT, [B.orgId, A.auditId, '06', 'iso-y', 't', '************', null]);
    expect(out.error, 'expected the parent trigger to raise').toBeDefined();
  });

  it('org B can insert a finding on its own audit (control for the trigger)', async () => {
    const out = await runAs(B.orgId, B.userId, INSERT, [B.orgId, B.auditId, '06', 'iso-z', 't', '************', null]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });
});

describe('append-only, even for the own org', () => {
  it('UPDATE and DELETE are denied', async () => {
    const upd = await runAs(A.orgId, A.userId, "update audit_findings set evidence_masked = 'AKIAFAKEFAKEFAKE1234' where id = $1", [A.findingId]);
    expect(upd.error).toBeDefined();
    const del = await runAs(A.orgId, A.userId, 'delete from audit_findings where id = $1', [A.findingId]);
    expect(del.error).toBeDefined();
  });
});
