import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { appPool, closePools, seedOrg, type SeededOrg } from './setup/db';

/**
 * Exercises the SQL guard triggers on audits / audit_modules against EVERY (from, to)
 * pair of the transition tables in CONTRACT C (mirrors canTransitionAudit /
 * canTransitionModule in @audit/shared). All statements run as audit_app inside a
 * transaction that is rolled back, so nothing is committed.
 */

const AUDIT_STATUSES = ['created', 'queued', 'running', 'completed', 'completed_partial', 'failed', 'cancelled'] as const;
const AUDIT_TERMINAL = new Set(['completed', 'completed_partial', 'failed', 'cancelled']);
const AUDIT_LEGAL: Record<string, string[]> = {
  created: ['queued', 'cancelled'],
  queued: ['running', 'cancelled', 'failed'],
  running: ['completed', 'completed_partial', 'failed', 'cancelled'],
};

const MODULE_STATUSES = ['pending', 'running', 'completed', 'not_assessed', 'not_applicable', 'error', 'skipped', 'cancelled'] as const;
const MODULE_TERMINAL = new Set(['completed', 'not_assessed', 'not_applicable', 'error', 'skipped', 'cancelled']);
// pending -> running | any terminal; running -> any terminal | pending (retry only)
const MODULE_LEGAL: Record<string, string[]> = {
  pending: ['running', ...MODULE_TERMINAL],
  running: ['pending', ...MODULE_TERMINAL],
};

let A: SeededOrg;
let B: SeededOrg;

beforeAll(async () => {
  A = await seedOrg('sm-a');
  B = await seedOrg('sm-b');
});
afterAll(closePools);

interface Failure {
  code?: string;
  message: string;
}

/** Runs `fn` as audit_app with org context, always rolling back. */
async function inTx<T>(org: SeededOrg, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [
      org.orgId,
      org.userId,
    ]);
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** Runs one statement and returns the error (or null). Setup statements use client.query directly and must succeed. */
async function attempt(c: PoolClient, sql: string, params: unknown[] = []): Promise<Failure | null> {
  try {
    await c.query(sql, params);
    return null;
  } catch (e) {
    const err = e as Failure;
    return { code: err.code, message: err.message };
  }
}

async function insertAudit(c: PoolClient, org: SeededOrg, status: string, snapshotId = org.snapshotId): Promise<string> {
  const r = await c.query(
    `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan)
     values ($1, $2, $3, $4, 'quick', $5, '{}'::jsonb) returning id`,
    [org.orgId, org.projectId, snapshotId, org.userId, status],
  );
  return r.rows[0].id as string;
}

async function insertModule(c: PoolClient, org: SeededOrg, auditId: string, status: string): Promise<string> {
  const r = await c.query(
    "insert into audit_modules (org_id, audit_id, module_id, status) values ($1, $2, '06', $3) returning id",
    [org.orgId, auditId, status],
  );
  return r.rows[0].id as string;
}

describe('audits: transition guard (every from/to pair)', () => {
  const pairs = AUDIT_STATUSES.flatMap((from) => AUDIT_STATUSES.filter((to) => to !== from).map((to) => ({ from, to })));

  it.each(pairs)('$from -> $to', async ({ from, to }: { from: string; to: string }) => {
    const legal = (AUDIT_LEGAL[from] ?? []).includes(to);
    const err = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, from);
      return attempt(c, 'update audits set status = $2 where id = $1', [id, to]);
    });
    if (legal) {
      expect(err, err?.message).toBeNull();
    } else {
      expect(err, `${from} -> ${to} must be rejected`).not.toBeNull();
      expect(err!.code).toBe('23514');
    }
  });

  it.each(AUDIT_STATUSES.map((s) => ({ s })))('same-status update from $s', async ({ s }: { s: string }) => {
    const err = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, s);
      return attempt(c, 'update audits set status = $2, cancel_requested = true where id = $1', [id, s]);
    });
    if (AUDIT_TERMINAL.has(s)) {
      expect(err, 'terminal audits are immutable').not.toBeNull();
      expect(err!.code).toBe('23514');
    } else {
      expect(err, err?.message).toBeNull(); // cancel_requested etc. must stay writable
    }
  });

  it.each([...AUDIT_TERMINAL].map((s) => ({ s })))('terminal $s: unrelated columns are frozen too', async ({ s }: { s: string }) => {
    const err = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, s);
      return attempt(c, "update audits set error_message = 'x' where id = $1", [id]);
    });
    expect(err).not.toBeNull();
    expect(err!.code).toBe('23514');
  });

  it('org_id, project_id and snapshot_id are immutable', async () => {
    // One failed statement aborts its transaction, so each probe gets its own.
    const snap = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, 'queued');
      return attempt(c, 'update audits set snapshot_id = $2 where id = $1', [id, A.freshSnapshotId]);
    });
    expect(snap?.code).toBe('23514');

    const proj = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, 'queued');
      const p2 = (
        await c.query("insert into projects (org_id, name, source_type, created_by) values ($1, 'sm-p2-' || md5(random()::text), 'zip', $2) returning id", [
          A.orgId,
          A.userId,
        ])
      ).rows[0].id as string;
      return attempt(c, 'update audits set project_id = $2 where id = $1', [id, p2]);
    });
    expect(proj?.code).toBe('23514');
    const org = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, 'queued');
      // Either the guard (23514) or the RLS WITH CHECK (42501) must stop an org change.
      return attempt(c, 'update audits set org_id = $2 where id = $1', [id, B.orgId]);
    });
    expect(org).not.toBeNull();
    expect(['23514', '42501']).toContain(org!.code);
  });
});

describe('audit_modules: transition guard (every from/to pair)', () => {
  const pairs = MODULE_STATUSES.flatMap((from) => MODULE_STATUSES.filter((to) => to !== from).map((to) => ({ from, to })));

  it.each(pairs)('$from -> $to', async ({ from, to }: { from: string; to: string }) => {
    const legal = (MODULE_LEGAL[from] ?? []).includes(to);
    const err = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, auditId, from);
      return attempt(c, 'update audit_modules set status = $2 where id = $1', [id, to]);
    });
    if (legal) {
      expect(err, err?.message).toBeNull();
    } else {
      expect(err, `${from} -> ${to} must be rejected`).not.toBeNull();
      expect(err!.code).toBe('23514');
    }
  });

  it('running -> pending is allowed for modules only (audits never go backwards)', async () => {
    const mod = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, auditId, 'running');
      return attempt(c, "update audit_modules set status = 'pending' where id = $1", [id]);
    });
    expect(mod).toBeNull();
    const aud = await inTx(A, async (c) => {
      const id = await insertAudit(c, A, 'running');
      return attempt(c, "update audits set status = 'queued' where id = $1", [id]);
    });
    expect(aud?.code).toBe('23514');
  });

  it.each(MODULE_STATUSES.map((s) => ({ s })))('same-status update from $s', async ({ s }: { s: string }) => {
    const err = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, auditId, s);
      return attempt(c, 'update audit_modules set status = $2, heartbeat_at = now() where id = $1', [id, s]);
    });
    if (MODULE_TERMINAL.has(s)) {
      expect(err, 'terminal modules are immutable').not.toBeNull();
      expect(err!.code).toBe('23514');
    } else {
      expect(err, err?.message).toBeNull(); // heartbeat/attempts updates must stay possible
    }
  });

  it('org_id, audit_id and module_id are immutable', async () => {
    const mid = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, auditId, 'pending');
      return attempt(c, "update audit_modules set module_id = '07' where id = $1", [id]);
    });
    expect(mid?.code).toBe('23514');

    const aud = await inTx(A, async (c) => {
      const a1 = await insertAudit(c, A, 'running');
      const a2 = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, a1, 'pending');
      return attempt(c, 'update audit_modules set audit_id = $2 where id = $1', [id, a2]);
    });
    expect(aud?.code).toBe('23514');

    const org = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      const id = await insertModule(c, A, auditId, 'pending');
      return attempt(c, 'update audit_modules set org_id = $2 where id = $1', [id, B.orgId]);
    });
    expect(org).not.toBeNull();
    expect(['23514', '42501']).toContain(org!.code);
  });

  it('(audit_id, module_id) is unique', async () => {
    const err = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      await insertModule(c, A, auditId, 'pending');
      return attempt(c, "insert into audit_modules (org_id, audit_id, module_id) values ($1, $2, '06')", [A.orgId, auditId]);
    });
    expect(err?.code).toBe('23505');
  });
});

describe('audits INSERT: snapshot must belong to the same project and org', () => {
  it('control: own project + own snapshot is accepted', async () => {
    const err = await inTx(A, async (c) => attempt(c, "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) values ($1, $2, $3, $4, 'quick', '{}'::jsonb)", [A.orgId, A.projectId, A.snapshotId, A.userId]));
    expect(err, err?.message).toBeNull();
  });

  it("org A cannot create an audit on org B's snapshot (even with A's project)", async () => {
    const err = await inTx(A, async (c) => attempt(c, "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) values ($1, $2, $3, $4, 'quick', '{}'::jsonb)", [A.orgId, A.projectId, B.snapshotId, A.userId]));
    expect(err, 'foreign snapshot must be rejected').not.toBeNull();
    expect(err!.code).toBe('23503');
  });

  it("org A cannot create an audit on org B's project", async () => {
    const err = await inTx(A, async (c) => attempt(c, "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) values ($1, $2, $3, $4, 'quick', '{}'::jsonb)", [A.orgId, B.projectId, B.snapshotId, A.userId]));
    expect(err).not.toBeNull();
  });

  it("a snapshot of another project of the same org is rejected", async () => {
    const err = await inTx(A, async (c) => {
      const p2 = (
        await c.query("insert into projects (org_id, name, source_type, created_by) values ($1, 'sm-other-' || md5(random()::text), 'zip', $2) returning id", [
          A.orgId,
          A.userId,
        ])
      ).rows[0].id as string;
      return attempt(c, "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) values ($1, $2, $3, $4, 'quick', '{}'::jsonb)", [A.orgId, p2, A.snapshotId, A.userId]);
    });
    expect(err?.code).toBe('23503');
  });

  it("org B cannot insert an audit labelled org A (WITH CHECK)", async () => {
    const err = await inTx(B, async (c) => attempt(c, "insert into audits (org_id, project_id, snapshot_id, created_by, profile, plan) values ($1, $2, $3, $4, 'quick', '{}'::jsonb)", [A.orgId, A.projectId, A.snapshotId, B.userId]));
    expect(err).not.toBeNull();
  });
});

describe('check constraints', () => {
  it.each([
    ["insert into audits (org_id, project_id, snapshot_id, profile, plan) values ($1, $2, $3, 'bogus', '{}'::jsonb)", 'unknown profile'],
    ["insert into audits (org_id, project_id, snapshot_id, profile, status, plan) values ($1, $2, $3, 'quick', 'bogus', '{}'::jsonb)", 'unknown audit status'],
  ])('%s (%s)', async (sql: string) => {
    const err = await inTx(A, async (c) => attempt(c, sql, [A.orgId, A.projectId, A.snapshotId]));
    expect(err?.code).toBe('23514');
  });

  it('unknown module status and error_kind are rejected', async () => {
    const st = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      return attempt(c, "insert into audit_modules (org_id, audit_id, module_id, status) values ($1, $2, '06', 'bogus')", [A.orgId, auditId]);
    });
    expect(st?.code).toBe('23514');
    const kind = await inTx(A, async (c) => {
      const auditId = await insertAudit(c, A, 'running');
      return attempt(c, "insert into audit_modules (org_id, audit_id, module_id, error_kind) values ($1, $2, '06', 'bogus')", [A.orgId, auditId]);
    });
    expect(kind?.code).toBe('23514');
  });
});
