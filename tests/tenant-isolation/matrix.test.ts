import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, migratorPool, newUuid, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';
import { seedFinding } from './setup/findings-seed';

/**
 * Tenant isolation matrix: every tenant table x SELECT/INSERT/UPDATE/DELETE x
 * contexts { own org, other org, no context, garbage context }.
 * Every statement runs as audit_app inside a transaction that is rolled back.
 *
 * ADDING A TENANT TABLE REQUIRES A ROW IN `TABLES` BELOW (and catalog.test.ts will
 * fail until you add it, because it checks every table that has an org_id column).
 *
 * Assumed column names (migration 0001-0003): see the SQL in each row. If a migration
 * renames a column, update the row here.
 */

type Own = 'allowed' | 'denied' | 'any'; // 'any' = policy may go either way; only cross-tenant is asserted

interface TableSpec {
  table: string;
  /** Column holding the tenant id (organizations is keyed by its own id). */
  key: string;
  /** Statements take $1 = target org id, $2 = acting user id, $3 = extra uuid. */
  select: string;
  insert: string;
  update: string;
  delete: string;
  /** What the OWN-org context may do. */
  own: { select: Own; insert: Own; update: Own; delete: Own };
  /** Extra param builder for inserts that need a value besides org/user. */
  extra?: () => unknown;
}

const TABLES: TableSpec[] = [
  {
    table: 'organizations',
    key: 'id',
    select: 'select id as k from organizations',
    // $1 is always a fresh uuid: an org may never create a different org through the app role.
    insert: "insert into organizations (id, name) values ($1, 'iso-insert')",
    update: 'update organizations set name = name where id = $1',
    delete: 'delete from organizations where id = $1',
    own: { select: 'allowed', insert: 'any', update: 'any', delete: 'any' },
  },
  {
    table: 'org_members',
    key: 'org_id',
    select: 'select org_id as k from org_members',
    insert: "insert into org_members (org_id, user_id, role) values ($1, $2, 'member')",
    update: 'update org_members set role = role where org_id = $1',
    delete: 'delete from org_members where org_id = $1',
    own: { select: 'allowed', insert: 'any', update: 'any', delete: 'any' },
  },
  {
    table: 'sessions',
    key: 'org_id',
    select: 'select org_id as k from sessions',
    insert:
      "insert into sessions (org_id, user_id, token_hash, expires_at) values ($1, $2, decode(md5(random()::text) || md5(random()::text), 'hex'), now() + interval '1 day')",
    update: 'update sessions set user_agent = user_agent where org_id = $1',
    delete: 'delete from sessions where org_id = $1',
    own: { select: 'allowed', insert: 'any', update: 'any', delete: 'any' },
  },
  {
    table: 'projects',
    key: 'org_id',
    select: 'select org_id as k from projects',
    insert: "insert into projects (org_id, name, source_type, created_by) values ($1, 'iso-insert-' || md5(random()::text), 'zip', $2)",
    update: 'update projects set name = name where org_id = $1',
    delete: 'delete from projects where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'allowed' },
  },
  {
    table: 'audit_log',
    key: 'org_id',
    select: 'select org_id as k from audit_log',
    insert:
      "insert into audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata) values ($1, $2, 'user', 'isolation.test', 'project', $3, '{}'::jsonb)",
    // Append-only: UPDATE/DELETE are not granted to audit_app at all, in every context.
    update: "update audit_log set action = 'tampered' where org_id = $1",
    delete: 'delete from audit_log where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => newUuid(),
  },
  {
    // Sprint 2. $3 = a project id of org A (FK target; the other-org case must still fail WITH CHECK).
    table: 'uploads',
    key: 'org_id',
    select: 'select org_id as k from uploads',
    insert:
      "insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, object_key) values ($1, $3, $2, 'uploaded', 'iso-insert.zip', 1, 'tenants/iso/uploads/iso-insert.zip')",
    update: 'update uploads set original_filename = original_filename where org_id = $1',
    delete: 'delete from uploads where org_id = $1', // not granted to audit_app
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'denied' },
    extra: () => A.projectId,
  },
  {
    // Immutable: SELECT/INSERT only. $3 = org A's spare upload (no snapshot yet, so UNIQUE(upload_id) is not hit).
    table: 'snapshots',
    key: 'org_id',
    select: 'select org_id as k from snapshots',
    insert:
      "insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key) select $1::uuid, u.project_id, u.id, decode(repeat('ef', 32), 'hex'), 1, 1, 'tenants/iso/snapshots/iso-insert.tar.gz' from uploads u where u.id = $3",
    update: 'update snapshots set file_count = file_count where org_id = $1',
    delete: 'delete from snapshots where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.spareUploadId,
  },
  // ---------------------------------------------------------------- Sprint 3
  {
    // One row per org (PK org_id), so an own-org INSERT is a unique violation: only cross-tenant is asserted.
    table: 'org_policies',
    key: 'org_id',
    select: 'select org_id as k from org_policies',
    insert: 'insert into org_policies (org_id) values ($1)',
    update: 'update org_policies set llm_policy = llm_policy where org_id = $1',
    delete: 'delete from org_policies where org_id = $1', // not granted
    own: { select: 'allowed', insert: 'any', update: 'allowed', delete: 'denied' },
  },
  {
    // Immutable. $3 = org A's snapshot that has no detection yet (PK snapshot_id is free).
    table: 'snapshot_detections',
    key: 'org_id',
    select: 'select org_id as k from snapshot_detections',
    insert:
      "insert into snapshot_detections (snapshot_id, org_id, detector_version, detected) values ($3, $1, 'iso-insert', '{}'::jsonb)",
    update: "update snapshot_detections set detector_version = 'tampered' where org_id = $1",
    delete: 'delete from snapshot_detections where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.freshSnapshotId,
  },
  {
    // $3 = org A's snapshot. INSERT ... SELECT so the other-org case still names A's project/snapshot.
    table: 'audits',
    key: 'org_id',
    select: 'select org_id as k from audits',
    insert:
      "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) select $1::uuid, s.project_id, s.id, $2, 'quick', '{}'::jsonb from snapshots s where s.id = $3",
    update: 'update audits set cancel_requested = cancel_requested where org_id = $1',
    delete: 'delete from audits where org_id = $1', // not granted
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'denied' },
    extra: () => A.snapshotId,
  },
  {
    // $3 = org A's audit.
    table: 'audit_modules',
    key: 'org_id',
    select: 'select org_id as k from audit_modules',
    insert: "insert into audit_modules (org_id, audit_id, module_id) values ($1, $3, '99')",
    update: 'update audit_modules set reason = reason where org_id = $1',
    delete: 'delete from audit_modules where org_id = $1', // not granted
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'denied' },
    extra: () => A.auditId,
  },
  {
    // Append-only. $3 = org A's audit.
    table: 'audit_events',
    key: 'org_id',
    select: 'select org_id as k from audit_events',
    insert: "insert into audit_events (org_id, audit_id, seq, type) values ($1, $3, 1000, 'iso.test')",
    update: "update audit_events set type = 'tampered' where org_id = $1",
    delete: 'delete from audit_events where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  // ---------------------------------------------------------------- Sprint 4
  {
    // Append-only. $3 = org A's audit. rule_id is random so the unique key is never hit.
    table: 'audit_findings',
    key: 'org_id',
    select: 'select org_id as k from audit_findings',
    insert:
      "insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked) values ($1, $3, '06', 'gitleaks', 'iso', 'iso-' || md5(random()::text), 'iso finding', 'low', 'likely', 'a.txt', 1, '************')",
    update: "update audit_findings set title = 'tampered' where org_id = $1",
    delete: 'delete from audit_findings where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  // ---------------------------------------------------------------- Sprint 5
  {
    // Append-only. $3 = org A's audit. Name is random so UNIQUE (audit_id, ecosystem, name, version, file_path) is never hit.
    table: 'audit_dependencies',
    key: 'org_id',
    select: 'select org_id as k from audit_dependencies',
    insert:
      "insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, file_path) values ($1, $3, 'npm', 'iso-' || md5(random()::text), '1.0.0', 'direct', 'package-lock.json')",
    update: "update audit_dependencies set name = 'tampered' where org_id = $1",
    delete: 'delete from audit_dependencies where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  {
    // Append-only. UNIQUE (audit_id, kind) and the seeded SBOM row on A's audit make an own-org INSERT a
    // unique violation here, so only cross-tenant is asserted in this matrix; audit-findings-package.test.ts
    // covers the own-org insert on a fresh audit.
    table: 'audit_artifacts',
    key: 'org_id',
    select: 'select org_id as k from audit_artifacts',
    insert:
      "insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256) values ($1, $3, 'sbom_cyclonedx', 'tenants/iso/sbom.cdx.json', 10, decode(repeat('ab', 32), 'hex'))",
    update: 'update audit_artifacts set size_bytes = size_bytes where org_id = $1',
    delete: 'delete from audit_artifacts where org_id = $1',
    own: { select: 'allowed', insert: 'any', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  {
    // Append-only. PK audit_id + the seeded scan row make an own-org INSERT a unique violation (see above).
    table: 'audit_dependency_scans',
    key: 'org_id',
    select: 'select org_id as k from audit_dependency_scans',
    insert:
      "insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, ecosystems) values ($3, $1, 'trivy', 'iso', '[]'::jsonb)",
    update: "update audit_dependency_scans set scanner = 'tampered' where org_id = $1",
    delete: 'delete from audit_dependency_scans where org_id = $1',
    own: { select: 'allowed', insert: 'any', update: 'denied', delete: 'denied' },
    extra: () => A.auditId,
  },
  // ---------------------------------------------------------------- Sprint 6 (findings engine, migration 0010)
  {
    // Mutable (status lifecycle) but never deletable. $3 = org A's audit; fingerprint is random so
    // UNIQUE (project_id, fingerprint) is never hit. The update is a no-op on a mutable column so the guard trigger passes.
    table: 'findings',
    key: 'org_id',
    select: 'select org_id as k from findings',
    insert:
      "insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence, first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at) select $1::uuid, a.project_id, md5(random()::text) || md5(random()::text), '06', 'iso-rule', 'iso finding', 'low', '{}'::jsonb, 'likely', a.id, a.id, now(), now() from audits a where a.id = $3",
    update: 'update findings set last_detected_at = last_detected_at where org_id = $1',
    delete: 'delete from findings where org_id = $1', // no DELETE anywhere
    own: { select: 'allowed', insert: 'allowed', update: 'allowed', delete: 'denied' },
    extra: () => A.auditId,
  },
  {
    // Contract does not say whether occurrences are append-only, so own-org UPDATE is 'any'
    // (cross-tenant is still asserted). UNIQUE (finding_id, audit_id) + the seeded row make an own-org INSERT
    // a unique violation: findings-lifecycle.test.ts covers the own-org insert on a fresh audit.
    // $3 = org A's seeded finding id.
    table: 'finding_occurrences',
    key: 'org_id',
    select: 'select org_id as k from finding_occurrences',
    insert:
      "insert into finding_occurrences (org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at) select $1::uuid, f.id, f.first_seen_audit_id, (select id from audit_findings where audit_id = f.first_seen_audit_id limit 1), 'a.txt', 1, now() from findings f where f.id = $3",
    update: "update finding_occurrences set file_path = 'tampered' where org_id = $1",
    delete: 'delete from finding_occurrences where org_id = $1',
    own: { select: 'allowed', insert: 'any', update: 'any', delete: 'denied' },
    extra: () => AF,
  },
  {
    // Append-only (SELECT/INSERT). $3 = org A's seeded finding id.
    table: 'finding_events',
    key: 'org_id',
    select: 'select org_id as k from finding_events',
    insert: "insert into finding_events (org_id, finding_id, type, actor_user_id, payload) values ($1, $3, 'iso.test', $2, '{}'::jsonb)",
    update: "update finding_events set type = 'tampered' where org_id = $1",
    delete: 'delete from finding_events where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'denied', delete: 'denied' },
    extra: () => AF,
  },
];

type Op = 'select' | 'insert' | 'update' | 'delete';
const OPS: Op[] = ['select', 'insert', 'update', 'delete'];
type CtxName = 'own' | 'other' | 'none' | 'garbage';

let A: SeededOrg;
let B: SeededOrg;
/** Sprint 6: org A's seeded finding id (finding + occurrence + event committed for both orgs). */
let AF: string;

beforeAll(async () => {
  A = await seedOrg('a');
  B = await seedOrg('b');
  AF = (await seedFinding(A)).findingId;
  await seedFinding(B);
});
afterAll(closePools);

/** Resolves a context name to (context org, context user, org id the statement targets). */
function plan(ctx: CtxName): { ctxOrg: string | null; ctxUser: string | null; target: string } {
  switch (ctx) {
    case 'own': // A acts on A
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: A.orgId };
    case 'other': // A acts on B's rows
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: B.orgId };
    case 'none': // nothing set: fail closed
      return { ctxOrg: null, ctxUser: null, target: A.orgId };
    case 'garbage': // unparseable GUC value
      return { ctxOrg: 'not-a-uuid', ctxUser: 'not-a-uuid', target: A.orgId };
  }
}

/** True when the statement was blocked: an error, or nothing touched/visible. */
const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

async function exec(spec: TableSpec, op: Op, ctx: CtxName): Promise<Outcome> {
  const { ctxOrg, ctxUser, target } = plan(ctx);
  const sql = spec[op];
  if (op === 'select') return runAs(ctxOrg, ctxUser, sql);
  if (spec.table === 'organizations' && op === 'insert') {
    return runAs(ctxOrg, ctxUser, sql, [newUuid()]);
  }
  const params: unknown[] = [target, ctxUser === 'not-a-uuid' ? A.userId : ctxUser ?? A.userId];
  if (spec.extra) params.push(spec.extra());
  // For 'other' the INSERT must carry org B's id while the context is org A (WITH CHECK must reject it).
  return runAs(ctxOrg, ctxUser, pinUnusedParams(sql), params.slice(0, countParams(sql)));
}

/**
 * Postgres cannot infer the type of a bind parameter that sits below the highest one used but
 * is never referenced (42P18). Give each such parameter a type with a harmless CTE prefix.
 */
function pinUnusedParams(sql: string): string {
  const used = new Set([...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  const max = countParams(sql);
  const unused: number[] = [];
  for (let i = 1; i < max; i++) if (!used.has(i)) unused.push(i);
  if (!unused.length || /^\s*with\b/i.test(sql)) return sql;
  return `with ${unused.map((i) => `_unused${i} as (select $${i}::text)`).join(', ')} ${sql}`;
}

function countParams(sql: string): number {
  const nums = [...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
}

describe.each(TABLES)('tenant isolation: $table', (spec) => {
  describe.each(OPS)('%s', (op) => {
    it('own org behaves per policy', async () => {
      const expected = spec.own[op];
      const out = await exec(spec, op, 'own');
      if (expected === 'allowed') {
        expect(out.error, out.error?.message).toBeUndefined();
        expect(out.rowCount).toBeGreaterThan(0);
        if (op === 'select') {
          // Own-org SELECT must show own rows and nothing else.
          expect(out.rows.every((r) => r.k === A.orgId)).toBe(true);
        }
      } else if (expected === 'denied') {
        expect(out.error, 'expected a permission error').toBeDefined();
      }
      // 'any': nothing to assert for the own org beyond not leaking (covered by the other cases).
    });

    it('other org: zero rows affected/visible, or an error', async () => {
      const out = await exec(spec, op, 'other');
      if (op === 'select') {
        // Context A must never see a row that belongs to B.
        expect(out.rows.some((r) => r.k === B.orgId)).toBe(false);
      } else if (spec.table === 'organizations' && op === 'insert') {
        expect(blocked(out)).toBe(true);
      } else {
        expect(blocked(out)).toBe(true);
      }
    });

    it('no context: zero rows or denied', async () => {
      const out = await exec(spec, op, 'none');
      if (op === 'select') {
        expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      } else {
        expect(blocked(out)).toBe(true);
      }
    });

    it('garbage context: zero rows or denied', async () => {
      const out = await exec(spec, op, 'garbage');
      if (op === 'select') {
        expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      } else {
        expect(blocked(out)).toBe(true);
      }
    });
  });
});

/**
 * Sprint 2: targeted cross-tenant reads by primary key. The matrix above proves
 * "no foreign rows in a full scan"; these prove a guessed id is useless too.
 */
describe('uploads / snapshots: cross-tenant access by id', () => {
  it('control: org A can read its own upload, manifest and snapshot', async () => {
    const up = await runAs(A.orgId, A.userId, 'select id, manifest from uploads where id = $1', [A.uploadId]);
    expect(up.error, up.error?.message).toBeUndefined();
    expect(up.rowCount).toBe(1);
    expect(up.rows[0].manifest).not.toBeNull();
    const sn = await runAs(A.orgId, A.userId, 'select id from snapshots where id = $1', [A.snapshotId]);
    expect(sn.rowCount).toBe(1);
  });

  it("org B cannot read org A's upload row by id", async () => {
    const out = await runAs(B.orgId, B.userId, 'select * from uploads where id = $1', [A.uploadId]);
    expect(out.rowCount).toBe(0);
  });

  it("org B cannot read org A's manifest (even selecting only that column)", async () => {
    const out = await runAs(B.orgId, B.userId, 'select manifest from uploads where id = $1', [A.uploadId]);
    expect(out.rowCount).toBe(0);
    // The manifest holds file paths: make sure none of A's paths show up in any row B can see.
    // (B's own seeded manifest also contains a 'secret-<its own suffix>' path, so compare against A's exact path.)
    const aRows = await migratorPool.query('select manifest::text as m from uploads where id = $1', [A.uploadId]);
    const aPath = /secret-[^"]+/.exec(String(aRows.rows[0].m))?.[0];
    expect(aPath).toBeTruthy();
    const all = await runAs(B.orgId, B.userId, 'select manifest::text as m from uploads');
    expect(all.rowCount).toBeGreaterThan(0);
    expect(all.rows.some((r) => String(r.m).includes(aPath as string))).toBe(false);
  });

  it("org B cannot read org A's snapshot by id", async () => {
    const out = await runAs(B.orgId, B.userId, 'select * from snapshots where id = $1', [A.snapshotId]);
    expect(out.rowCount).toBe(0);
  });

  it("org B cannot read org A's project by id", async () => {
    const out = await runAs(B.orgId, B.userId, 'select * from projects where id = $1', [A.projectId]);
    expect(out.rowCount).toBe(0);
  });

  it("org B cannot update org A's upload by id", async () => {
    const out = await runAs(B.orgId, B.userId, "update uploads set status = 'rejected' where id = $1", [A.uploadId]);
    expect(blocked(out)).toBe(true);
  });

  it('org B cannot insert an upload into org A (WITH CHECK)', async () => {
    const out = await runAs(
      B.orgId,
      B.userId,
      "insert into uploads (org_id, project_id, created_by, status, original_filename, object_key) values ($1, $2, $3, 'uploaded', 'x.zip', 'k')",
      [A.orgId, A.projectId, B.userId],
    );
    expect(blocked(out)).toBe(true);
  });

  it("projects.last_snapshot_id can point at the org's own snapshot (control)", async () => {
    const out = await runAs(A.orgId, A.userId, 'update projects set last_snapshot_id = $1 where id = $2', [A.snapshotId, A.projectId]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  /**
   * Postgres runs foreign-key checks as the table owner, which bypasses RLS. A plain
   * single-column FK therefore ACCEPTS another org's snapshot id. If this test fails,
   * the fix is a composite FK (org_id, last_snapshot_id) -> snapshots (org_id, id)
   * (needs UNIQUE (org_id, id) on snapshots) or a same-org CHECK trigger, in a new migration.
   */
  it("org A cannot point projects.last_snapshot_id at org B's snapshot", async () => {
    const out = await runAs(A.orgId, A.userId, 'update projects set last_snapshot_id = $1 where id = $2', [B.snapshotId, A.projectId]);
    expect(blocked(out)).toBe(true);
  });

  it("org B cannot repoint org A's project at B's own snapshot", async () => {
    const out = await runAs(B.orgId, B.userId, 'update projects set last_snapshot_id = $1 where id = $2', [B.snapshotId, A.projectId]);
    expect(out.error === undefined ? out.rowCount : 0).toBe(0);
  });
});
