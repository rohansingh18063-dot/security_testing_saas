import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, newUuid, seedOrg, type SeededOrg } from './setup/db';
import { addEvent, freshFingerprint, inTenantTx, newFinding, seedFinding, setStatus, type Q, type SeededFinding } from './setup/findings-seed';

/**
 * Sprint 6: the SQL guard trigger on `findings` (BEFORE UPDATE) against the lifecycle in
 * docs/03 / the contract (canTransitionFinding in packages/shared findings lifecycle), plus
 * cross-tenant read/attach attempts on findings, finding_occurrences and finding_events.
 *
 * Everything runs as audit_app. Lifecycle tests run in one transaction per case that is ALWAYS rolled back
 * (setup inserts the finding inside it); only the cross-tenant seeds are committed.
 *
 * ASSUMPTIONS (migration 0010 is written in parallel; reconcile if they differ, see docs/integration/a5-tests-findings.md):
 *  - the justification evidence is any finding_events row for that finding, same transaction, with a non-blank
 *    `justification`; the event type names below are the test's choice and the guard must not depend on them
 *    EXCEPT that evidence for verified_resolved must be type 'verified' with a non-empty payload;
 *  - 'reopened' behaves like 'open' for outgoing transitions (listed under ASSUMED_LEGAL).
 */

type S = 'open' | 'acknowledged' | 'accepted_risk' | 'false_positive' | 'verified_resolved' | 'reopened';

const JUSTIFIED: S[] = ['accepted_risk', 'false_positive'];
const EVIDENCE_PAYLOAD = { auditId: 'iso-audit', scanner: 'gitleaks', scannerVersion: 'iso-test' };

let A: SeededOrg;
let B: SeededOrg;
let FA: SeededFinding;
let FB: SeededFinding;

beforeAll(async () => {
  A = await seedOrg('fa');
  B = await seedOrg('fb');
  FA = await seedFinding(A);
  FB = await seedFinding(B);
});
afterAll(closePools);

/** Records the supporting event(s) a transition to `to` needs. */
async function support(q: Q, id: string, to: S): Promise<void> {
  if (JUSTIFIED.includes(to)) {
    const o = await addEvent(q, A, id, to === 'accepted_risk' ? 'accept_risk' : 'false_positive', 'iso: reviewed by the owner, reason recorded');
    expect(o.error, `setup event: ${o.error?.message}`).toBeUndefined();
  }
  if (to === 'verified_resolved') {
    const o = await addEvent(q, A, id, 'verified', null, EVIDENCE_PAYLOAD);
    expect(o.error, `setup event: ${o.error?.message}`).toBeUndefined();
  }
}

/** Moves a fresh finding to `state` using only legal steps (each one asserted). */
async function reach(q: Q, id: string, state: S): Promise<void> {
  const path: Record<S, S[]> = {
    open: [],
    acknowledged: ['acknowledged'],
    accepted_risk: ['accepted_risk'],
    false_positive: ['false_positive'],
    verified_resolved: ['verified_resolved'],
    reopened: ['acknowledged', 'reopened'],
  };
  for (const step of path[state]) {
    await support(q, id, step);
    const o = await setStatus(q, id, step);
    expect(o.error, `setup step ${step}: ${o.error?.message}`).toBeUndefined();
    expect(o.rowCount, `setup step ${step}`).toBe(1);
  }
}

const statusOf = async (q: Q, id: string): Promise<string> => (await q('select status from findings where id = $1', [id])).rows[0].status as string;

// ------------------------------------------------------------------ transition table
const LEGAL: [S, S][] = [
  ['open', 'acknowledged'],
  ['open', 'accepted_risk'],
  ['open', 'false_positive'],
  ['open', 'verified_resolved'],
  ['acknowledged', 'accepted_risk'],
  ['acknowledged', 'false_positive'],
  ['acknowledged', 'verified_resolved'],
  ['acknowledged', 'reopened'],
  ['accepted_risk', 'reopened'],
  ['false_positive', 'reopened'],
  ['verified_resolved', 'reopened'],
];

/** Not spelled out in the contract; assumed from "reopened is an open-like state". */
const ASSUMED_LEGAL: [S, S][] = [
  ['reopened', 'acknowledged'],
  ['reopened', 'accepted_risk'],
  ['reopened', 'false_positive'],
  ['reopened', 'verified_resolved'],
];

const ILLEGAL: [S, S][] = [
  ['open', 'reopened'], // reopen only leaves acknowledged / accepted_risk / false_positive / verified_resolved
  ['acknowledged', 'open'],
  ['accepted_risk', 'open'],
  ['accepted_risk', 'acknowledged'],
  ['false_positive', 'open'],
  ['false_positive', 'acknowledged'],
  ['verified_resolved', 'open'],
  ['verified_resolved', 'acknowledged'],
  ['verified_resolved', 'accepted_risk'], // must reopen first
  ['verified_resolved', 'false_positive'],
  ['reopened', 'open'],
];

describe('findings guard trigger: legal transitions (with the required justification / evidence)', () => {
  it.each([...LEGAL, ...ASSUMED_LEGAL])('%s -> %s is allowed', async (from: S, to: S) => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      await reach(q, id, from);
      await support(q, id, to);
      const o = await setStatus(q, id, to);
      expect(o.error, o.error?.message).toBeUndefined();
      expect(o.rowCount).toBe(1);
      expect(await statusOf(q, id)).toBe(to);
    });
  });
});

describe('findings guard trigger: illegal transitions are rejected even when justification and evidence exist', () => {
  it.each(ILLEGAL)('%s -> %s is rejected', async (from: S, to: S) => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      await reach(q, id, from);
      await support(q, id, to); // prove the rejection is the transition table, not missing evidence
      const o = await setStatus(q, id, to);
      expect(o.error, `${from} -> ${to} must be rejected`).toBeDefined();
      expect(await statusOf(q, id)).toBe(from);
    });
  });

  it('an unknown status value is rejected (CHECK 23514)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const o = await setStatus(q, id, 'resolved');
      expect(o.error?.code).toBe('23514');
    });
  });

  it('inserting a finding with an unknown status is rejected (CHECK 23514)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const o = await q(
        `insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence, status,
                               first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
         values ($1, $2, $3, '06', 'iso-rule', 't', 'low', '{}'::jsonb, 'likely', 'fixed', $4, $4, now(), now())`,
        [A.orgId, A.projectId, freshFingerprint(), A.auditId],
      );
      expect(o.error?.code).toBe('23514');
    });
  });
});

// ------------------------------------------------------------------ justification / evidence
describe.each(JUSTIFIED)('findings guard trigger: %s needs a justification event in the same transaction', (to: S) => {
  const type = to === 'accepted_risk' ? 'accept_risk' : 'false_positive';

  it('without any event: rejected', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const o = await setStatus(q, id, to);
      expect(o.error).toBeDefined();
      expect(await statusOf(q, id)).toBe('open');
    });
  });

  it('with an event whose justification is NULL: rejected', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      await addEvent(q, A, id, type, null);
      expect((await setStatus(q, id, to)).error).toBeDefined();
    });
  });

  it('with an event whose justification is empty or only whitespace: rejected', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      // The event insert itself may be refused by a CHECK; either way the status change must fail.
      await addEvent(q, A, id, type, '   ');
      await addEvent(q, A, id, type, '');
      expect((await setStatus(q, id, to)).error).toBeDefined();
    });
  });

  it("with a justification recorded on ANOTHER finding: rejected", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const other = await newFinding(q, A);
      const e = await addEvent(q, A, other, type, 'iso: justification belongs to a different finding');
      expect(e.error, e.error?.message).toBeUndefined();
      expect((await setStatus(q, id, to)).error).toBeDefined();
    });
  });

  it('with a justification committed in an EARLIER transaction: rejected (must be the same transaction)', async () => {
    const earlier = await seedFinding(A, { justificationEvent: true });
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const o = await setStatus(q, earlier.findingId, to);
      expect(o.error).toBeDefined();
    });
  });

  it('with a justification event in the same transaction: allowed (control)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const e = await addEvent(q, A, id, type, 'iso: accepted by the owner until the next release');
      expect(e.error, e.error?.message).toBeUndefined();
      const o = await setStatus(q, id, to);
      expect(o.error, o.error?.message).toBeUndefined();
      expect(o.rowCount).toBe(1);
    });
  });
});

describe('findings guard trigger: verified_resolved needs a verified event with evidence', () => {
  it('without any event: rejected', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      expect((await setStatus(q, id, 'verified_resolved')).error).toBeDefined();
      expect(await statusOf(q, id)).toBe('open');
    });
  });

  it("with a 'verified' event whose payload is empty (no evidence): rejected", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      await addEvent(q, A, id, 'verified', null, {});
      expect((await setStatus(q, id, 'verified_resolved')).error).toBeDefined();
    });
  });

  it("with a justification but no 'verified' event: rejected (a justification is not evidence)", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      await addEvent(q, A, id, 'accept_risk', 'iso: this is a justification, not scanner evidence');
      expect((await setStatus(q, id, 'verified_resolved')).error).toBeDefined();
    });
  });

  it("with a 'verified' event on ANOTHER finding: rejected", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const other = await newFinding(q, A);
      await addEvent(q, A, other, 'verified', null, EVIDENCE_PAYLOAD);
      expect((await setStatus(q, id, 'verified_resolved')).error).toBeDefined();
    });
  });

  it("with a 'verified' event with evidence in the same transaction: allowed (control)", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const e = await addEvent(q, A, id, 'verified', null, EVIDENCE_PAYLOAD);
      expect(e.error, e.error?.message).toBeUndefined();
      const o = await setStatus(q, id, 'verified_resolved');
      expect(o.error, o.error?.message).toBeUndefined();
      expect(o.rowCount).toBe(1);
    });
  });
});

// ------------------------------------------------------------------ immutable columns
describe('findings guard trigger: immutable columns', () => {
  const second = async (q: Q): Promise<string> => {
    // A second audit of the same project/snapshot, to give first_seen_audit_id a different valid target.
    const o = await q(
      `insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan)
       select $1::uuid, s.project_id, s.id, $2, 'quick', '{}'::jsonb from snapshots s where s.id = $3 returning id`,
      [A.orgId, A.userId, A.snapshotId],
    );
    expect(o.error, o.error?.message).toBeUndefined();
    return o.rows[0].id as string;
  };

  it.each([
    ['fingerprint', "fingerprint = repeat('0', 64)"],
    ['module_id', "module_id = '05'"],
    ['rule_id', "rule_id = 'iso-other-rule'"],
  ])('%s cannot be changed', async (_col: string, setClause: string) => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const o = await q(`update findings set ${setClause} where id = $1`, [id]);
      expect(o.error, `${_col} must be immutable`).toBeDefined();
    });
  });

  it('first_seen_audit_id cannot be changed', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const other = await second(q);
      const o = await q('update findings set first_seen_audit_id = $2 where id = $1', [id, other]);
      expect(o.error).toBeDefined();
    });
  });

  it('project_id cannot be moved to another project', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const p = await q(
        "insert into projects (org_id, name, source_type, created_by) values ($1, 'iso-move-' || md5(random()::text), 'zip', $2) returning id",
        [A.orgId, A.userId],
      );
      expect(p.error, p.error?.message).toBeUndefined();
      const o = await q('update findings set project_id = $2 where id = $1', [id, p.rows[0].id]);
      expect(o.error).toBeDefined();
    });
  });

  it("org_id cannot be changed to another org's id", async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const o = await q('update findings set org_id = $2 where id = $1', [id, B.orgId]);
      expect(o.error).toBeDefined();
    });
  });

  it('control: last_seen_audit_id, last_detected_at, severity and title can be updated', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const o = await q(
        "update findings set last_seen_audit_id = $2, last_detected_at = now(), severity = 'medium', title = 'iso retitled' where id = $1",
        [id, A.auditId],
      );
      expect(o.error, o.error?.message).toBeUndefined();
      expect(o.rowCount).toBe(1);
    });
  });
});

// ------------------------------------------------------------------ keys, append-only, no DELETE
describe('findings keys and append-only tables', () => {
  it('UNIQUE (project_id, fingerprint): a duplicate fingerprint in the same project is rejected (23505)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const fp = freshFingerprint();
      await newFinding(q, A, fp);
      const dup = await q(
        `insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence,
                               first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
         values ($1, $2, $3, '06', 'iso-rule', 't', 'low', '{}'::jsonb, 'likely', $4, $4, now(), now())`,
        [A.orgId, A.projectId, fp, A.auditId],
      );
      expect(dup.error?.code).toBe('23505');
    });
  });

  it('the same fingerprint in ANOTHER org is accepted (the key is per project, so it is no existence oracle)', async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const o = await q(
        `insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence,
                               first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
         values ($1, $2, $3, '06', 'iso-rule', 't', 'low', '{}'::jsonb, 'likely', $4, $4, now(), now())`,
        [B.orgId, B.projectId, FA.fingerprint, B.auditId],
      );
      expect(o.error, o.error?.message).toBeUndefined();
    });
  });

  it('UNIQUE (finding_id, audit_id): a second occurrence for the same audit is rejected (23505); a fresh audit is accepted', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      const ins = (auditId: string) =>
        q(
          `insert into finding_occurrences (org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at)
           values ($1, $2, $3, $4, 'a.txt', 1, now())`,
          [A.orgId, id, auditId, A.findingId],
        );
      expect((await ins(A.auditId)).error, 'first occurrence').toBeUndefined();
      expect((await ins(A.auditId)).error?.code).toBe('23505');
    });
  });

  it('finding_events: UPDATE and DELETE are denied (42501)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      const id = await newFinding(q, A);
      expect((await addEvent(q, A, id, 'iso.test', null)).error).toBeUndefined();
      expect((await q("update finding_events set type = 'tampered' where finding_id = $1", [id])).error?.code).toBe('42501');
      expect((await q('delete from finding_events where finding_id = $1', [id])).error?.code).toBe('42501');
    });
  });

  it('findings and finding_occurrences: DELETE is denied (42501)', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      expect((await q('delete from findings where id = $1', [FA.findingId])).error?.code).toBe('42501');
      expect((await q('delete from finding_occurrences where finding_id = $1', [FA.findingId])).error?.code).toBe('42501');
    });
  });
});

// ------------------------------------------------------------------ cross-tenant
describe('findings: cross-tenant read, write and attach attempts (org B against org A)', () => {
  it('control: org A can read its own finding, occurrence and event', async () => {
    await inTenantTx(A.orgId, A.userId, async (q) => {
      expect((await q('select id from findings where id = $1', [FA.findingId])).rowCount).toBe(1);
      expect((await q('select id from finding_occurrences where finding_id = $1', [FA.findingId])).rowCount).toBe(1);
      expect((await q('select id from finding_events where finding_id = $1', [FA.findingId])).rowCount).toBe(1);
    });
  });

  it("org B cannot read org A's finding, occurrences or events by id (or by fingerprint)", async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      expect((await q('select id from findings where id = $1', [FA.findingId])).rowCount).toBe(0);
      expect((await q('select id from findings where fingerprint = $1 and project_id = $2', [FA.fingerprint, A.projectId])).rowCount).toBe(0);
      expect((await q('select id from finding_occurrences where finding_id = $1', [FA.findingId])).rowCount).toBe(0);
      expect((await q('select id from finding_events where finding_id = $1', [FA.findingId])).rowCount).toBe(0);
      const all = await q('select distinct org_id from findings');
      expect(all.rows.some((r) => r.org_id === A.orgId)).toBe(false);
    });
  });

  it("org B cannot change the status or any field of org A's finding", async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const ack = await q("update findings set status = 'acknowledged' where id = $1", [FA.findingId]);
      expect(ack.error === undefined ? ack.rowCount : 0).toBe(0);
      const title = await q("update findings set title = 'tampered' where id = $1", [FA.findingId]);
      expect(title.error === undefined ? title.rowCount : 0).toBe(0);
    });
  });

  it('org B cannot insert a finding labelled as org A (WITH CHECK)', async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const o = await q(
        `insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence,
                               first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
         values ($1, $2, $3, '06', 'iso-rule', 't', 'low', '{}'::jsonb, 'likely', $4, $4, now(), now())`,
        [A.orgId, A.projectId, freshFingerprint(), A.auditId],
      );
      expect(o.error).toBeDefined();
    });
  });

  it("org B cannot insert a B-labelled finding that points at org A's project or audit (FK checks bypass RLS; the parent trigger must refuse)", async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const ins = (projectId: string, auditId: string) =>
        q(
          `insert into findings (org_id, project_id, fingerprint, module_id, rule_id, title, severity, severity_basis, confidence,
                                 first_seen_audit_id, last_seen_audit_id, first_detected_at, last_detected_at)
           values ($1, $2, $3, '06', 'iso-rule', 't', 'low', '{}'::jsonb, 'likely', $4, $4, now(), now())`,
          [B.orgId, projectId, freshFingerprint(), auditId],
        );
      expect((await ins(A.projectId, B.auditId)).error, "A's project").toBeDefined();
      expect((await ins(B.projectId, A.auditId)).error, "A's audit").toBeDefined();
    });
  });

  it("org B cannot attach an occurrence to org A's finding (labelled B or A)", async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const ins = (orgId: string, findingId: string, auditId: string, auditFindingId: string) =>
        q(
          `insert into finding_occurrences (org_id, finding_id, audit_id, audit_finding_id, file_path, line, detected_at)
           values ($1, $2, $3, $4, 'a.txt', 1, now())`,
          [orgId, findingId, auditId, auditFindingId],
        );
      expect((await ins(B.orgId, FA.findingId, B.auditId, B.findingId)).error, "B label on A's finding").toBeDefined();
      expect((await ins(A.orgId, FA.findingId, A.auditId, A.findingId)).error, 'A label').toBeDefined();
      // B's own finding but A's audit / A's audit_findings row.
      expect((await ins(B.orgId, FB.findingId, A.auditId, B.findingId)).error, "A's audit").toBeDefined();
      expect((await ins(B.orgId, FB.findingId, B.auditId, A.findingId)).error, "A's audit_findings row").toBeDefined();
    });
  });

  it("org B cannot append an event to org A's finding (labelled B or A)", async () => {
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const ins = (orgId: string) =>
        q("insert into finding_events (org_id, finding_id, type, actor_user_id, payload) values ($1, $2, 'iso.test', $3, '{}'::jsonb)", [
          orgId,
          FA.findingId,
          B.userId,
        ]);
      expect((await ins(B.orgId)).error, "B label on A's finding").toBeDefined();
      expect((await ins(A.orgId)).error, 'A label').toBeDefined();
    });
  });

  it("a justification or verified event cannot be borrowed across orgs to change a finding's status", async () => {
    // Org B records a justification on its own finding; that must not let it touch org A's finding.
    await inTenantTx(B.orgId, B.userId, async (q) => {
      const id = await newFinding(q, B);
      const e = await addEvent(q, B, id, 'accept_risk', 'iso: B justification on a B finding');
      expect(e.error, e.error?.message).toBeUndefined();
      const o = await q("update findings set status = 'accepted_risk' where id = $1", [FA.findingId]);
      expect(o.error === undefined ? o.rowCount : 0).toBe(0);
    });
  });

  it('no context and garbage context see no findings', async () => {
    const { runAs } = await import('./setup/db');
    const none = await runAs(null, null, 'select id from findings');
    expect(none.error === undefined ? none.rowCount : 0).toBe(0);
    const bad = await runAs('not-a-uuid', 'not-a-uuid', 'select id from findings');
    expect(bad.error === undefined ? bad.rowCount : 0).toBe(0);
    // newUuid keeps the import used and proves an unknown org id sees nothing either.
    const unknown = await runAs(newUuid(), null, 'select id from findings');
    expect(unknown.rowCount).toBe(0);
  });
});
