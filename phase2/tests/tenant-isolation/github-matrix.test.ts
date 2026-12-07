import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';
import { seedGithub, type SeededGithub } from './setup/github-seed';

/**
 * Tenant isolation matrix for migration 0016: github_installations and github_repos x
 * SELECT/INSERT/UPDATE/DELETE x contexts { own org, other org, no context, garbage context }.
 *
 * Same semantics as matrix.test.ts (every statement runs as audit_app inside a rolled-back transaction),
 * but self-contained so the live matrix file is not touched. The integrator may instead paste the two rows
 * from README-phase2.md into matrix.test.ts and delete this file.
 *
 * Statements take $1 = target org id and, where needed, $2 = an installation row id of org A.
 * 'any' = policy may go either way for the OWN org (only cross-tenant is asserted), used where the
 * contract for 0016 does not fix whether UPDATE/DELETE is granted (unlinking may delete or soft-delete).
 */

type Own = 'allowed' | 'denied' | 'any';
type Op = 'select' | 'insert' | 'update' | 'delete';
type CtxName = 'own' | 'other' | 'none' | 'garbage';

interface TableSpec {
  table: string;
  select: string;
  insert: string;
  update: string;
  delete: string;
  own: { select: Own; insert: Own; update: Own; delete: Own };
  /** Extra bind value placed in $2 for inserts that need a parent row. */
  extra?: () => unknown;
}

const TABLES: TableSpec[] = [
  {
    table: 'github_installations',
    select: 'select org_id as k from github_installations',
    // Random installation_id so UNIQUE (org_id, installation_id) is never hit.
    insert:
      "insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions) values ($1, floor(random() * 1e12)::bigint + 1, 'iso-insert', 'Organization', 'selected', '{}'::jsonb)",
    update: 'update github_installations set account_login = account_login where org_id = $1',
    delete: 'delete from github_installations where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'any', delete: 'any' },
  },
  {
    // $2 = org A's installation row id (parent). For the other-org case the row names org B while the
    // context is org A, so WITH CHECK (and the parent-visibility trigger) must reject it.
    table: 'github_repos',
    select: 'select org_id as k from github_repos',
    insert:
      "insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private) values ($1, $2, floor(random() * 1e12)::bigint + 1, 'iso/insert-' || md5(random()::text), 'main', false)",
    update: 'update github_repos set default_branch = default_branch where org_id = $1',
    delete: 'delete from github_repos where org_id = $1',
    own: { select: 'allowed', insert: 'allowed', update: 'any', delete: 'any' },
    extra: () => GA.installationRowId,
  },
];

const OPS: Op[] = ['select', 'insert', 'update', 'delete'];

let A: SeededOrg;
let B: SeededOrg;
let GA: SeededGithub;

beforeAll(async () => {
  A = await seedOrg('gh-a');
  B = await seedOrg('gh-b');
  GA = await seedGithub(A, 'a');
  await seedGithub(B, 'b');
});
afterAll(closePools);

function plan(ctx: CtxName): { ctxOrg: string | null; ctxUser: string | null; target: string } {
  switch (ctx) {
    case 'own':
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: A.orgId };
    case 'other': // A acts on B's rows
      return { ctxOrg: A.orgId, ctxUser: A.userId, target: B.orgId };
    case 'none':
      return { ctxOrg: null, ctxUser: null, target: A.orgId };
    case 'garbage':
      return { ctxOrg: 'not-a-uuid', ctxUser: 'not-a-uuid', target: A.orgId };
  }
}

const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

function exec(spec: TableSpec, op: Op, ctx: CtxName): Promise<Outcome> {
  const { ctxOrg, ctxUser, target } = plan(ctx);
  const sql = spec[op];
  if (op === 'select') return runAs(ctxOrg, ctxUser, sql);
  const params: unknown[] = [target];
  // Only the repos insert references $2; passing a bind value the statement never uses would be a protocol error.
  if (op === 'insert' && spec.extra) params.push(spec.extra());
  return runAs(ctxOrg, ctxUser, sql, params);
}

describe.each(TABLES)('tenant isolation (github): $table', (spec) => {
  describe.each(OPS)('%s', (op) => {
    it('own org behaves per policy', async () => {
      const expected = spec.own[op];
      const out = await exec(spec, op, 'own');
      if (expected === 'allowed') {
        expect(out.error, out.error?.message).toBeUndefined();
        expect(out.rowCount).toBeGreaterThan(0);
        if (op === 'select') expect(out.rows.every((r) => r.k === A.orgId)).toBe(true);
      } else if (expected === 'denied') {
        expect(out.error, 'expected a permission error').toBeDefined();
      }
    });

    it('other org: zero rows affected/visible, or an error', async () => {
      const out = await exec(spec, op, 'other');
      if (op === 'select') {
        expect(out.rows.some((r) => r.k === B.orgId)).toBe(false);
      } else {
        expect(blocked(out)).toBe(true);
      }
    });

    it('no context: zero rows or denied', async () => {
      const out = await exec(spec, op, 'none');
      if (op === 'select') expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      else expect(blocked(out)).toBe(true);
    });

    it('garbage context: zero rows or denied', async () => {
      const out = await exec(spec, op, 'garbage');
      if (op === 'select') expect(out.error === undefined ? out.rowCount : 0).toBe(0);
      else expect(blocked(out)).toBe(true);
    });
  });
});
