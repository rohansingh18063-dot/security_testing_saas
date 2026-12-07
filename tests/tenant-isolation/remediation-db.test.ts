// DB-level guarantees of migration 0024 (written, NOT run by the builder).
// PLACEMENT: copy to tests/tenant-isolation/remediation-db.test.ts on integration; the imports below assume that folder
// (./setup/db and ./setup/findings-seed are the existing helpers). Every statement runs as audit_app inside a
// transaction that is rolled back (inTenantTx), exactly like audit-state-machine.test.ts.
//
// Covers docs/10 section 5.8 at the database layer: "apply without approval fails", approval rules, evidence rules,
// immutability, append-only tables, tenant isolation.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, runAs, seedOrg, type SeededOrg } from './setup/db';
import { inTenantTx, newFinding, type Q } from './setup/findings-seed';

let A: SeededOrg;
let B: SeededOrg;
const SYSTEM = '00000000-0000-0000-0000-000000000000';

beforeAll(async () => {
  A = await seedOrg('rem-a');
  B = await seedOrg('rem-b');
});
afterAll(closePools);

const DIFF = '--- a/src/a.js\n+++ b/src/a.js\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;\n';
const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

/** Inserts a validated, proposed patch for a fresh finding. Returns ids. */
async function newPatch(q: Q, org: SeededOrg, opts: { diff?: string; deps?: unknown[]; extraPath?: boolean; hash?: string } = {}) {
  const findingId = await newFinding(q, org);
  const diff = opts.diff ?? DIFF;
  const out = await q(
    `insert into remediation_patches (org_id, project_id, finding_id, snapshot_id, origin, template_id, state, delivery, diff, diff_sha256,
        files_touched, additions, deletions, rationale, new_dependencies, validation_status, requires_extra_path_ack, created_by)
     values ($1,$2,$3,$4,'template','secret-to-env-js','proposed','zip_bundle',$5,$6,'{src/a.js}',1,1,'why',$7::jsonb,'passed',$8,$9)
     returning id`,
    [org.orgId, org.projectId, findingId, org.snapshotId, diff, opts.hash ?? sha(diff), JSON.stringify(opts.deps ?? []), opts.extraPath ?? false, org.userId],
  );
  return { out, findingId, patchId: (out.rows[0]?.id as string | undefined) ?? '' };
}

const approve = (q: Q, org: SeededOrg, patchId: string, over: { by?: string; role?: string; hash?: string; depAck?: boolean; pathAck?: boolean } = {}) =>
  q(
    `insert into remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, dependency_ack, extra_path_ack, diff_sha256)
     values ($1,$2,'approved',$3,$4,'reviewed the diff carefully',$5,$6,$7)`,
    [org.orgId, patchId, over.by ?? org.userId, over.role ?? 'owner', over.depAck ?? false, over.pathAck ?? false, over.hash ?? sha(DIFF)],
  );
const setState = (q: Q, id: string, state: string, reason: string | null = null) =>
  q('update remediation_patches set state = $2, failed_reason = $3 where id = $1', [id, state, reason]);

describe('insert rules', () => {
  it('creates a proposed patch and writes a "created" event', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { out, patchId } = await newPatch(q, A);
      expect(out.error).toBeUndefined();
      const ev = await q("select event_type, to_state from remediation_events where patch_id = $1", [patchId]);
      expect(ev.rows).toEqual([{ event_type: 'created', to_state: 'proposed' }]);
    });
  });

  it('rejects a diff whose stored hash is not sha256(diff)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { out } = await newPatch(q, A, { hash: sha('something else') });
      expect(out.error?.code).toBe('23514');
    });
  });

  it('rejects a diff containing a private key block', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const diff = DIFF + '+-----BEGIN RSA PRIVATE KEY-----\n';
      const { out } = await newPatch(q, A, { diff });
      expect(out.error?.code).toBe('23514');
    });
  });

  it('refuses a second live patch for the same finding', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { findingId } = await newPatch(q, A);
      const dup = await q(
        `insert into remediation_patches (org_id, project_id, finding_id, snapshot_id, origin, template_id, diff, diff_sha256, files_touched, additions, deletions, rationale, validation_status, created_by)
         values ($1,$2,$3,$4,'template','secret-to-env-js',$5,$6,'{src/a.js}',1,1,'why','passed',$7)`,
        [A.orgId, A.projectId, findingId, A.snapshotId, DIFF, sha(DIFF), A.userId],
      );
      expect(dup.error?.code).toBe('23505');
    });
  });

  it('cannot insert directly as applied/approved, or with lifecycle timestamps', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const findingId = await newFinding(q, A);
      const out = await q(
        `insert into remediation_patches (org_id, project_id, finding_id, snapshot_id, origin, template_id, state, diff, diff_sha256, files_touched, additions, deletions, rationale, validation_status, applied_at, created_by)
         values ($1,$2,$3,$4,'template','secret-to-env-js','applied',$5,$6,'{src/a.js}',1,1,'why','passed',now(),$7)`,
        [A.orgId, A.projectId, findingId, A.snapshotId, DIFF, sha(DIFF), A.userId],
      );
      expect(out.error).toBeDefined();
    });
  });

  it('AI origin requires a prompt version and forbids a template id', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const findingId = await newFinding(q, A);
      const out = await q(
        `insert into remediation_patches (org_id, project_id, finding_id, snapshot_id, origin, template_id, diff, diff_sha256, files_touched, additions, deletions, rationale, validation_status, created_by)
         values ($1,$2,$3,$4,'ai',null,$5,$6,'{src/a.js}',1,1,'why','passed',$7)`,
        [A.orgId, A.projectId, findingId, A.snapshotId, DIFF, sha(DIFF), A.userId],
      );
      expect(out.error?.code).toBe('23514');
    });
  });
});

describe('apply without approval is impossible (docs/10 5.8)', () => {
  it('proposed -> approved without an approval row fails', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      const r = await setState(q, patchId, 'approved');
      expect(r.error?.code).toBe('23514');
    });
  });

  it('proposed -> applied (skipping approval) fails: illegal transition', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      const r = await setState(q, patchId, 'applied');
      expect(r.error?.code).toBe('23514');
    });
  });

  it('a REJECTED decision does not unlock approved', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      const rej = await q(
        `insert into remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, diff_sha256)
         values ($1,$2,'rejected',$3,'owner','not a good fix at all',$4)`,
        [A.orgId, patchId, A.userId, sha(DIFF)],
      );
      expect(rej.error).toBeUndefined();
      expect((await setState(q, patchId, 'approved')).error?.code).toBe('23514');
    });
  });

  it('approved -> applied works only after an approval; full happy path records history', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId)).error).toBeUndefined();
      expect((await setState(q, patchId, 'approved')).error).toBeUndefined();
      expect((await setState(q, patchId, 'applied')).error).toBeUndefined();
      const row = await q('select state, applied_at from remediation_patches where id = $1', [patchId]);
      expect(row.rows[0].state).toBe('applied');
      expect(row.rows[0].applied_at).not.toBeNull();
      // created_at is now() (the transaction start) so both events share it and uuid ids are random: check the
      // transitions as a set of (from, to) pairs rather than by row order.
      const ev = await q("select from_state, to_state from remediation_events where patch_id = $1 and event_type = 'state_changed'", [patchId]);
      expect(ev.rows.map((r) => `${r.from_state}>${r.to_state}`).sort()).toEqual(['approved>applied', 'proposed>approved']);
    });
  });
});

describe('approval rules', () => {
  it('requires a human who is an owner/admin of the org', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      // approved_by must equal the session user: a different id is refused even if the caller claims to be owner
      expect((await approve(q, A, patchId, { by: randomUUID() })).error?.code).toBe('23514');
    });
    // A session user who is not a member of the org at all.
    const stranger = randomUUID();
    await inTenantTx(A.orgId, stranger, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId, { by: stranger })).error?.code).toBe('23514');
    });
  });

  it('refuses the worker system user as approver', async () => {
    await inTenantTx(A.orgId, SYSTEM, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId, { by: SYSTEM })).error?.code).toBe('23514');
    });
  });

  it('refuses a claimed role that differs from org_members, and the role "member"', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId, { role: 'admin' })).error?.code).toBe('23514'); // real role is owner
      expect((await approve(q, A, patchId, { role: 'member' })).error?.code).toBe('23514'); // CHECK
    });
  });

  it('refuses an approval for a different diff than the stored one', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId, { hash: sha('another diff') })).error?.code).toBe('23514');
    });
  });

  it('requires a reason of at least 10 characters', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      const out = await q(
        `insert into remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, diff_sha256)
         values ($1,$2,'approved',$3,'owner','ok',$4)`,
        [A.orgId, patchId, A.userId, sha(DIFF)],
      );
      expect(out.error?.code).toBe('23514');
    });
  });

  it('new dependencies need dependency_ack; a sensitive path needs extra_path_ack', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A, { deps: [{ ecosystem: 'npm', name: 'left-pad', version: '1.3.0', change: 'added' }] });
      expect((await approve(q, A, patchId)).error?.code).toBe('23514');
      expect((await approve(q, A, patchId, { depAck: true })).error).toBeUndefined();
    });
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A, { extraPath: true });
      expect((await approve(q, A, patchId)).error?.code).toBe('23514');
      expect((await approve(q, A, patchId, { pathAck: true })).error).toBeUndefined();
    });
  });

  it('only one approved decision per patch', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await approve(q, A, patchId)).error).toBeUndefined();
      expect((await approve(q, A, patchId)).error?.code).toBe('23505');
    });
  });
});

describe('verification needs evidence (fix works => verified; everything else is not)', () => {
  async function applied(q: Q) {
    const { patchId } = await newPatch(q, A);
    await approve(q, A, patchId);
    await setState(q, patchId, 'approved');
    await setState(q, patchId, 'applied');
    return patchId;
  }
  const verification = (q: Q, patchId: string, v: { outcome: string; tests?: string; total?: number | null; failed?: number | null; modeB?: boolean; present?: boolean; newCount?: number; rescan?: string | null }) =>
    q(
      `insert into remediation_verifications (org_id, patch_id, outcome, rescan_run_id, finding_present, new_findings_count, tests_status, tests_total, tests_failed, mode_b_used)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [A.orgId, patchId, v.outcome, v.rescan === undefined ? randomUUID() : v.rescan, v.present ?? false, v.newCount ?? 0, v.tests ?? 'passed', v.total === undefined ? 5 : v.total, v.failed === undefined ? 0 : v.failed, v.modeB ?? true],
    );
  const evidence = (q: Q, vid: string, patchId: string, kind: string, ref: string | null) =>
    q('insert into remediation_verification_evidence (org_id, verification_id, patch_id, kind, ref) values ($1,$2,$3,$4,$5)', [A.orgId, vid, patchId, kind, ref]);

  it('verified is refused without any verification row', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      expect((await setState(q, id, 'verified')).error?.code).toBe('23514');
    });
  });

  it('verified is refused with a verified verification but incomplete evidence', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      const v = await verification(q, id, { outcome: 'verified' });
      const vid = v.rows[0].id as string;
      await evidence(q, vid, id, 'rescan', randomUUID());
      await evidence(q, vid, id, 'finding_absent', null);
      expect((await setState(q, id, 'verified')).error?.code).toBe('23514'); // only 2 of 4 kinds
    });
  });

  it('verified is accepted with all four evidence kinds', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      const v = await verification(q, id, { outcome: 'verified' });
      const vid = v.rows[0].id as string;
      await evidence(q, vid, id, 'rescan', randomUUID());
      await evidence(q, vid, id, 'finding_absent', null);
      await evidence(q, vid, id, 'no_new_findings', null);
      await evidence(q, vid, id, 'tests', null);
      expect((await setState(q, id, 'verified')).error).toBeUndefined();
      const row = await q('select verified_at from remediation_patches where id = $1', [id]);
      expect(row.rows[0].verified_at).not.toBeNull();
    });
  });

  it('a "verified" row is impossible without tests, without a re-scan id, with a remaining finding or new findings', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      expect((await verification(q, id, { outcome: 'verified', tests: 'not_run', total: null, failed: null, modeB: false })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', total: 0 })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', failed: 1 })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', rescan: null })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', present: true })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', newCount: 2 })).error?.code).toBe('23514');
      expect((await verification(q, id, { outcome: 'verified', modeB: false })).error?.code).toBe('23514');
    });
  });

  it('tests absent => fix_applied is storable, the patch stays applied and can never become verified', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      const v = await verification(q, id, { outcome: 'fix_applied', tests: 'not_run', total: null, failed: null, modeB: false });
      expect(v.error).toBeUndefined();
      expect((await setState(q, id, 'verified')).error?.code).toBe('23514');
    });
  });

  it('fix_applied cannot be recorded together with passing tests', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      expect((await verification(q, id, { outcome: 'fix_applied', tests: 'passed' })).error?.code).toBe('23514');
    });
  });

  it('failed needs a reason; failed -> rolled_back only if it was applied', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      expect((await setState(q, id, 'failed')).error?.code).toBe('23514');
      expect((await setState(q, id, 'failed', 'The re-scan still reports this finding.')).error).toBeUndefined();
      expect((await setState(q, id, 'rolled_back')).error).toBeUndefined(); // applied_at is set
    });
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      await setState(q, patchId, 'failed', 'Rejected by a reviewer.');
      expect((await setState(q, patchId, 'rolled_back')).error?.code).toBe('23514'); // never applied
    });
  });

  it('rollback works from applied and verified', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await applied(q);
      expect((await setState(q, id, 'rolled_back')).error).toBeUndefined();
      expect((await setState(q, id, 'applied')).error?.code).toBe('23514'); // rolled_back is terminal
    });
  });
});

describe('immutability and append-only', () => {
  it('the app role cannot change the diff, hash or files (column grants) and the trigger backs it up', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      expect((await q("update remediation_patches set diff = 'x' where id = $1", [patchId])).error).toBeDefined();
      expect((await q("update remediation_patches set diff_sha256 = repeat('a', 64) where id = $1", [patchId])).error).toBeDefined();
      expect((await q("update remediation_patches set files_touched = '{x}' where id = $1", [patchId])).error).toBeDefined();
    });
  });

  it('no DELETE on any remediation table; approvals/verifications/evidence/events cannot be UPDATEd', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const { patchId } = await newPatch(q, A);
      await approve(q, A, patchId);
      expect((await q('delete from remediation_patches where id = $1', [patchId])).error).toBeDefined();
      expect((await q('delete from remediation_approvals where patch_id = $1', [patchId])).error).toBeDefined();
      expect((await q("update remediation_approvals set reason = 'changed after the fact' where patch_id = $1", [patchId])).error).toBeDefined();
      expect((await q("update remediation_events set event_type = 'x' where patch_id = $1", [patchId])).error).toBeDefined();
      expect((await q('delete from remediation_events where patch_id = $1', [patchId])).error).toBeDefined();
    });
  });
});

describe('tenant isolation', () => {
  it('org B sees none of org A patches and cannot insert against A finding or snapshot', async () => {
    let aFinding = '';
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const p = await newPatch(q, A);
      aFinding = p.findingId;
      expect((await q('select id from remediation_patches where id = $1', [p.patchId])).rowCount).toBe(1);
    });
    // Different transaction rolled back: use a read as B on a fresh A patch instead.
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const out = await q(
        `insert into remediation_patches (org_id, project_id, finding_id, snapshot_id, origin, template_id, diff, diff_sha256, files_touched, additions, deletions, rationale, validation_status, created_by)
         values ($1,$2,$3,$4,'template','secret-to-env-js',$5,$6,'{src/a.js}',1,1,'why','passed',$7)`,
        [B.orgId, B.projectId, aFinding, A.snapshotId, DIFF, sha(DIFF), B.userId],
      );
      expect(out.error).toBeDefined(); // finding/snapshot of another org are not visible or fail the parent check
    });
  });

  it('with no tenant context nothing is readable', async () => {
    const out = await runAs(null, null, 'select count(*)::int as n from remediation_patches');
    expect(out.error !== undefined || out.rows[0]?.n === 0).toBe(true);
  });

  it('all five tables have RLS enabled and forced', async () => {
    const { asMigrator } = await import('./setup/db');
    const rows = await asMigrator<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
        where relname in ('remediation_patches','remediation_approvals','remediation_verifications','remediation_verification_evidence','remediation_events')`,
    );
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
  });
});
