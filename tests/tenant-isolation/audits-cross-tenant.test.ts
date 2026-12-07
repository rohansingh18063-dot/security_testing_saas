import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asMigrator, closePools, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';

/**
 * Sprint 3: targeted cross-tenant access by id. matrix.test.ts proves a full scan shows
 * no foreign rows; these prove that a guessed id is useless for org B too.
 */

let A: SeededOrg;
let B: SeededOrg;

beforeAll(async () => {
  A = await seedOrg('xa');
  B = await seedOrg('xb');
});
afterAll(closePools);

const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

describe('controls: org A sees its own Sprint 3 rows', () => {
  it.each([
    ['audits', 'select id from audits where id = $1', () => A.auditId],
    ['audit_modules', 'select id from audit_modules where id = $1', () => A.auditModuleId],
    ['audit_events', 'select id from audit_events where audit_id = $1', () => A.auditId],
    ['org_policies', 'select org_id from org_policies where org_id = $1', () => A.orgId],
    ['snapshot_detections', 'select snapshot_id from snapshot_detections where snapshot_id = $1', () => A.snapshotId],
  ] as [string, string, () => string][])('%s', async (_t: string, sql: string, id: () => string) => {
    const out = await runAs(A.orgId, A.userId, sql, [id()]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });
});

describe("org B cannot read org A's rows by id", () => {
  it.each([
    ['audits', 'select * from audits where id = $1', () => A.auditId],
    ['audits by project', 'select * from audits where project_id = $1', () => A.projectId],
    ['audit_modules', 'select * from audit_modules where id = $1', () => A.auditModuleId],
    ['audit_modules by audit', 'select * from audit_modules where audit_id = $1', () => A.auditId],
    ['audit_events', 'select * from audit_events where audit_id = $1', () => A.auditId],
    ['org_policies', 'select * from org_policies where org_id = $1', () => A.orgId],
    ['snapshot_detections', 'select * from snapshot_detections where snapshot_id = $1', () => A.snapshotId],
  ] as [string, string, () => string][])('%s', async (_t: string, sql: string, id: () => string) => {
    const out = await runAs(B.orgId, B.userId, sql, [id()]);
    expect(out.rowCount).toBe(0);
  });

  it("detection JSON from org A never appears in any row org B can see", async () => {
    const out = await runAs(B.orgId, B.userId, 'select detected::text as d from snapshot_detections');
    const [marker] = (await asMigrator<{ m: string }>('select detected->>$2 as m from snapshot_detections where snapshot_id = $1', [A.snapshotId, 'marker'])).map((r) => r.m);
    expect(out.rows.some((r) => String(r.d).includes(marker))).toBe(false);
  });
});

describe("org B cannot modify org A's rows", () => {
  it('cannot cancel org A\'s audit', async () => {
    const out = await runAs(B.orgId, B.userId, 'update audits set cancel_requested = true where id = $1', [A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  it("cannot change org A's module status", async () => {
    const out = await runAs(B.orgId, B.userId, "update audit_modules set status = 'cancelled' where id = $1", [A.auditModuleId]);
    expect(blocked(out)).toBe(true);
  });

  it("cannot flip org A's policy (enable Mode B / live scans)", async () => {
    const out = await runAs(B.orgId, B.userId, 'update org_policies set mode_b_enabled = true, live_scans_enabled = true where org_id = $1', [A.orgId]);
    expect(blocked(out)).toBe(true);
    const [row] = await asMigrator<{ mode_b_enabled: boolean; live_scans_enabled: boolean }>(
      'select mode_b_enabled, live_scans_enabled from org_policies where org_id = $1',
      [A.orgId],
    );
    expect(row).toEqual({ mode_b_enabled: false, live_scans_enabled: false });
  });

  it("cannot append events labelled as org A", async () => {
    const out = await runAs(B.orgId, B.userId, "insert into audit_events (org_id, audit_id, seq, type) values ($1, $2, 500, 'x')", [A.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  it("cannot write detections or modules labelled as org A", async () => {
    const det = await runAs(
      B.orgId,
      B.userId,
      "insert into snapshot_detections (snapshot_id, org_id, detector_version, detected) values ($1, $2, 'x', '{}'::jsonb)",
      [A.freshSnapshotId, A.orgId],
    );
    expect(blocked(det)).toBe(true);
    const mod = await runAs(B.orgId, B.userId, "insert into audit_modules (org_id, audit_id, module_id) values ($1, $2, '98')", [A.orgId, A.auditId]);
    expect(blocked(mod)).toBe(true);
  });

  /**
   * Foreign keys are checked as the table owner (RLS bypassed), so a row labelled with
   * org B's own id may still REFERENCE org A's audit. These two tests document that gap:
   * if they fail, the fix is a BEFORE INSERT trigger on audit_modules / audit_events
   * (run as the caller, like audits_check_snapshot) requiring the parent audit to be
   * visible in the same org. The row would be invisible to A (org_id = B), but the
   * integrity hole should still be closed.
   */
  it("org B cannot insert an audit_modules row (org B) under org A's audit", async () => {
    const out = await runAs(B.orgId, B.userId, "insert into audit_modules (org_id, audit_id, module_id) values ($1, $2, '97')", [B.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  it("org B cannot insert an audit_events row (org B) under org A's audit", async () => {
    const out = await runAs(B.orgId, B.userId, "insert into audit_events (org_id, audit_id, seq, type) values ($1, $2, 501, 'x')", [B.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });

  it("org B cannot create an audit_events row for org A's audit by reusing A's seq slot", async () => {
    const out = await runAs(B.orgId, B.userId, "insert into audit_events (org_id, audit_id, seq, type) values ($1, $2, 1, 'x')", [B.orgId, A.auditId]);
    expect(blocked(out)).toBe(true);
  });
});

describe('append-only and immutable tables, even for the own org', () => {
  it('audit_events: UPDATE and DELETE are denied', async () => {
    const upd = await runAs(A.orgId, A.userId, "update audit_events set type = 'x' where audit_id = $1", [A.auditId]);
    expect(upd.error).toBeDefined();
    const del = await runAs(A.orgId, A.userId, 'delete from audit_events where audit_id = $1', [A.auditId]);
    expect(del.error).toBeDefined();
  });

  it('snapshot_detections: UPDATE and DELETE are denied', async () => {
    const upd = await runAs(A.orgId, A.userId, "update snapshot_detections set detected = '{}'::jsonb where snapshot_id = $1", [A.snapshotId]);
    expect(upd.error).toBeDefined();
    const del = await runAs(A.orgId, A.userId, 'delete from snapshot_detections where snapshot_id = $1', [A.snapshotId]);
    expect(del.error).toBeDefined();
  });

  it('audit_events: seq is unique per audit', async () => {
    const out = await runAs(A.orgId, A.userId, "insert into audit_events (org_id, audit_id, seq, type) values ($1, $2, 1, 'dup')", [A.orgId, A.auditId]);
    expect(out.error?.code).toBe('23505');
  });
});

describe('org_policies defaults', () => {
  it('auth_create_account created the restrictive default row', async () => {
    const [row] = await asMigrator<{ mode_b_enabled: boolean; live_scans_enabled: boolean; llm_policy: string; monthly_ai_budget_cents: number | null }>(
      'select mode_b_enabled, live_scans_enabled, llm_policy, monthly_ai_budget_cents from org_policies where org_id = $1',
      [A.orgId],
    );
    expect(row).toEqual({ mode_b_enabled: false, live_scans_enabled: false, llm_policy: 'zdr_only', monthly_ai_budget_cents: null });
  });

  it('llm_policy only accepts the four contracted values', async () => {
    const bad = await runAs(A.orgId, A.userId, "update org_policies set llm_policy = 'everything' where org_id = $1", [A.orgId]);
    expect(bad.error?.code).toBe('23514');
    for (const v of ['disabled', 'zdr_only', 'redacted', 'allow_all']) {
      const ok = await runAs(A.orgId, A.userId, 'update org_policies set llm_policy = $2 where org_id = $1', [A.orgId, v]);
      expect(ok.error, ok.error?.message).toBeUndefined();
      expect(ok.rowCount).toBe(1);
    }
  });
});
