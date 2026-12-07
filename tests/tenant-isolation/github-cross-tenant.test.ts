import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, closePools, runAs, seedOrg, type Outcome, type SeededOrg } from './setup/db';
import { cleanupDeliveries, randomGithubId, seedGithub, type SeededGithub } from './setup/github-seed';

/**
 * Behavioural tests for migration 0016 beyond the generic matrix:
 *  - org B cannot read, change, claim or attach to org A's installation/repo rows (by guessed id too),
 *  - snapshots.commit_sha accepts 40 lowercase hex characters only,
 *  - github_webhook_seen / github_webhook_find_org behave as specified and are the only way in.
 * Column names follow the 0016 contract (see setup/github-seed.ts).
 */

let A: SeededOrg;
let B: SeededOrg;
let GA: SeededGithub;
let GB: SeededGithub;
const deliveries: string[] = [];

beforeAll(async () => {
  A = await seedOrg('gh-x-a');
  B = await seedOrg('gh-x-b');
  GA = await seedGithub(A, 'xa');
  GB = await seedGithub(B, 'xb');
});
afterAll(async () => {
  await cleanupDeliveries(deliveries);
  await closePools();
});

const blocked = (o: Outcome): boolean => o.error !== undefined || o.rowCount === 0;

describe('github rows: cross-tenant access by id', () => {
  it('control: org A can read its own installation and repo', async () => {
    const i = await runAs(A.orgId, A.userId, 'select id from github_installations where id = $1', [GA.installationRowId]);
    expect(i.error, i.error?.message).toBeUndefined();
    expect(i.rowCount).toBe(1);
    const r = await runAs(A.orgId, A.userId, 'select id from github_repos where id = $1', [GA.repoRowId]);
    expect(r.rowCount).toBe(1);
  });

  it("org B cannot read org A's installation by row id or by GitHub's installation_id", async () => {
    const byRow = await runAs(B.orgId, B.userId, 'select * from github_installations where id = $1', [GA.installationRowId]);
    expect(byRow.rowCount).toBe(0);
    const byGhId = await runAs(B.orgId, B.userId, 'select * from github_installations where installation_id = $1::bigint', [GA.installationId]);
    expect(byGhId.rowCount).toBe(0);
  });

  it("org B cannot read org A's repo by row id, GitHub repo id or full name", async () => {
    for (const [sql, p] of [
      ['select * from github_repos where id = $1', GA.repoRowId],
      ['select * from github_repos where github_repo_id = $1::bigint', GA.githubRepoId],
      ['select * from github_repos where full_name = $1', GA.fullName],
    ] as const) {
      const out = await runAs(B.orgId, B.userId, sql, [p]);
      expect(out.rowCount, sql).toBe(0);
    }
  });

  it("none of org A's account login or repo names appear in any row org B can see", async () => {
    const inst = await runAs(B.orgId, B.userId, 'select account_login from github_installations');
    expect(inst.rowCount).toBeGreaterThan(0); // B's own seeded row
    expect(inst.rows.some((r) => String(r.account_login).includes('iso-xa'))).toBe(false);
    const repos = await runAs(B.orgId, B.userId, 'select full_name from github_repos');
    expect(repos.rows.some((r) => r.full_name === GA.fullName)).toBe(false);
  });

  it("org B cannot update, suspend or delete org A's installation", async () => {
    const upd = await runAs(B.orgId, B.userId, 'update github_installations set suspended_at = now() where id = $1', [GA.installationRowId]);
    expect(blocked(upd)).toBe(true);
    const del = await runAs(B.orgId, B.userId, 'delete from github_installations where id = $1', [GA.installationRowId]);
    expect(blocked(del)).toBe(true);
  });

  it("org B cannot update or delete org A's repo", async () => {
    const upd = await runAs(B.orgId, B.userId, "update github_repos set default_branch = 'tampered' where id = $1", [GA.repoRowId]);
    expect(blocked(upd)).toBe(true);
    const del = await runAs(B.orgId, B.userId, 'delete from github_repos where id = $1', [GA.repoRowId]);
    expect(blocked(del)).toBe(true);
  });

  it('org B cannot insert an installation or a repo into org A (WITH CHECK)', async () => {
    const inst = await runAs(
      B.orgId,
      B.userId,
      "insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions) values ($1, $2::bigint, 'x', 'User', 'all', '{}'::jsonb)",
      [A.orgId, randomGithubId()],
    );
    expect(blocked(inst)).toBe(true);
    const repo = await runAs(
      B.orgId,
      B.userId,
      "insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private) values ($1, $2, $3::bigint, 'x/y', 'main', false)",
      [A.orgId, GA.installationRowId, randomGithubId()],
    );
    expect(blocked(repo)).toBe(true);
  });

  /**
   * Postgres runs foreign-key checks as the table owner, which bypasses RLS: a plain FK accepts another org's
   * installation id. The parent-visibility trigger (as in 0007-0014) is what closes this. If this test fails,
   * the fix belongs in 0016 (BEFORE INSERT trigger that selects the parent under the caller's RLS).
   */
  it("org B cannot attach a repo of its own org to org A's installation row", async () => {
    const out = await runAs(
      B.orgId,
      B.userId,
      "insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private) values ($1, $2, $3::bigint, 'x/attach', 'main', false)",
      [B.orgId, GA.installationRowId, randomGithubId()],
    );
    expect(blocked(out)).toBe(true);
  });

  it('control: org B can attach a repo to its own installation', async () => {
    const out = await runAs(
      B.orgId,
      B.userId,
      "insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private) values ($1, $2, $3::bigint, 'x/own', 'main', false)",
      [B.orgId, GB.installationRowId, randomGithubId()],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('the same installation_id cannot be linked twice inside one org (unique violation)', async () => {
    const out = await runAs(
      A.orgId,
      A.userId,
      "insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions) values ($1, $2::bigint, 'dup', 'User', 'all', '{}'::jsonb)",
      [A.orgId, GA.installationId],
    );
    expect(out.error?.code).toBe('23505');
  });

  it('control: org A can point its project at its own repo row', async () => {
    const out = await runAs(A.orgId, A.userId, 'update projects set github_repo_row_id = $1 where id = $2', [GA.repoRowId, A.projectId]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  /**
   * Same FK-bypasses-RLS concern as projects.last_snapshot_id (matrix.test.ts). If this fails, add a same-org
   * trigger or composite FK for projects.github_repo_row_id in 0016 (the contract does not spell one out).
   */
  it("org A cannot point a project at org B's repo row", async () => {
    const out = await runAs(A.orgId, A.userId, 'update projects set github_repo_row_id = $1 where id = $2', [GB.repoRowId, A.projectId]);
    expect(blocked(out)).toBe(true);
  });

  it("org B cannot repoint org A's project at B's own repo row", async () => {
    const out = await runAs(B.orgId, B.userId, 'update projects set github_repo_row_id = $1 where id = $2', [GB.repoRowId, A.projectId]);
    expect(out.error === undefined ? out.rowCount : 0).toBe(0);
  });

  it('auto_sync is off for a project that was never configured', async () => {
    const out = await runAs(A.orgId, A.userId, 'select auto_sync from projects where id = $1', [A.projectId]);
    expect(out.rows[0].auto_sync).toBe(false);
  });
});

describe('snapshots.commit_sha CHECK (40 hex characters only)', () => {
  /**
   * Inserts one snapshot (plus the upload it hangs off, in the same statement) for org A as audit_app.
   * Whether 0016 relaxes snapshots.upload_id for GitHub snapshots is not in the contract, so the test always
   * supplies an upload and works either way.
   */
  const insertSnapshot = (commitSha: string | null): Promise<Outcome> =>
    runAs(
      A.orgId,
      A.userId,
      `with u as (
         insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, object_key)
         values ($1::uuid, $2, $3, 'uploaded', 'iso-sha.zip', 1, 'tenants/iso/uploads/sha-' || md5(random()::text) || '.zip')
         returning id
       )
       insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key, commit_sha)
       select $1::uuid, $2, u.id, decode(repeat('ef', 32), 'hex'), 1, 1, 'tenants/iso/snapshots/sha-' || md5(random()::text) || '.tar.gz', $4::text from u`,
      [A.orgId, A.projectId, A.userId, commitSha],
    );

  it('accepts a NULL commit_sha (ZIP snapshots) and a 40 lowercase hex sha', async () => {
    for (const sha of [null, 'a'.repeat(40), '0123456789abcdef0123456789abcdef01234567', randomBytes(20).toString('hex')]) {
      const out = await insertSnapshot(sha);
      expect(out.error, `${sha}: ${out.error?.message}`).toBeUndefined();
      expect(out.rowCount).toBe(1);
    }
  });

  it.each([
    ['empty string', ''],
    ['39 characters', 'a'.repeat(39)],
    ['41 characters', 'a'.repeat(41)],
    ['non-hex character', 'g'.repeat(40)],
    ['short sha (7)', 'abcdef0'],
    ['branch name', 'refs/heads/main'],
    ['trailing newline', `${'a'.repeat(40)}\n`],
    ['leading space', ` ${'a'.repeat(39)}`],
    ['sha-256 length (64)', 'a'.repeat(64)],
    ['SQL-looking text', "'; drop table snapshots; --"],
  ])('rejects %s with a check_violation', async (_label: string, sha: string) => {
    const out = await insertSnapshot(sha);
    expect(out.error, 'expected the CHECK to reject it').toBeDefined();
    expect(out.error?.code).toBe('23514'); // check_violation
  });

  it('a stored commit_sha cannot be changed afterwards (snapshots are immutable)', async () => {
    const out = await runAs(A.orgId, A.userId, "update snapshots set commit_sha = $1 where id = $2", ['b'.repeat(40), A.snapshotId]);
    expect(out.error, 'expected permission denied').toBeDefined();
  });
});

describe('github_webhook_seen', () => {
  const newId = (): string => {
    const id = `iso-delivery-${randomBytes(8).toString('hex')}`;
    deliveries.push(id);
    return id;
  };
  const seen = async (id: string): Promise<boolean> => {
    const res = await appPool.query('select github_webhook_seen($1) as new_delivery', [id]);
    return res.rows[0].new_delivery as boolean;
  };

  it('returns true for a new delivery id, then false for the same id', async () => {
    const id = newId();
    expect(await seen(id)).toBe(true);
    expect(await seen(id)).toBe(false);
    expect(await seen(id)).toBe(false);
  });

  it('treats different ids independently', async () => {
    const a = newId();
    const b = newId();
    expect(await seen(a)).toBe(true);
    expect(await seen(b)).toBe(true);
  });

  it('under a race, exactly one of several concurrent calls with the same id wins', async () => {
    const id = newId();
    const results = await Promise.all(Array.from({ length: 6 }, () => seen(id)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('works without any tenant context (the webhook is unauthenticated before the org lookup)', async () => {
    // appPool.query sets no app.current_org_id at all; the tests above already rely on that, this makes it explicit.
    const res = await appPool.query("select current_setting('app.current_org_id', true) as org");
    expect([null, '']).toContain(res.rows[0].org);
    expect(await seen(newId())).toBe(true);
  });

  it('audit_app cannot read, write or delete the table directly', async () => {
    const id = newId();
    await expect(appPool.query('select * from github_webhook_deliveries')).rejects.toMatchObject({ code: '42501' });
    await expect(
      appPool.query('insert into github_webhook_deliveries (delivery_id) values ($1)', [id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(appPool.query('delete from github_webhook_deliveries')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('github_webhook_find_org', () => {
  const find = (installationId: string) =>
    appPool.query('select org_id, installation_row_id from github_webhook_find_org($1::bigint)', [installationId]);

  it("maps a GitHub installation id to its org and our installation row, with no tenant context", async () => {
    const a = await find(GA.installationId);
    expect(a.rows).toEqual([{ org_id: A.orgId, installation_row_id: GA.installationRowId }]);
    const b = await find(GB.installationId);
    expect(b.rows).toEqual([{ org_id: B.orgId, installation_row_id: GB.installationRowId }]);
  });

  it('returns no rows for an unknown installation id', async () => {
    const res = await find(randomGithubId());
    expect(res.rows).toHaveLength(0);
  });

  it('returns only the two documented columns (nothing about the account or permissions leaks)', async () => {
    const res = await find(GA.installationId);
    expect(res.fields.map((f) => f.name).sort()).toEqual(['installation_row_id', 'org_id']);
  });
});
