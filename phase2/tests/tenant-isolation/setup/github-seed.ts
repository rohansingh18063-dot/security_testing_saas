import { randomBytes } from 'node:crypto';
import { migratorPool, type SeededOrg } from './db';

/**
 * Seed helper for the GitHub tests (migration 0016: github_installations, github_repos).
 * Kept out of setup/db.ts so the shared Phase 1 seed stays untouched (same approach as findings-seed.ts).
 *
 * ASSUMED COLUMNS (contract for 0016, see docs/12 Phase 2 / workstream A): if the real migration differs,
 * fix them here and in the SQL strings of github-*.test.ts, nothing else.
 *   github_installations(id, org_id, installation_id bigint, account_login, account_type,
 *                        repository_selection, permissions jsonb, created_at, suspended_at)
 *   github_repos(id, org_id, installation_row_id, github_repo_id bigint, full_name, default_branch, private)
 * All values below are obviously fake; no GitHub call is ever made.
 */

export interface SeededGithub {
  /** github_installations.id (our row id). */
  installationRowId: string;
  /** GitHub's numeric installation id, as a string (bigint does not fit a JS number in general). */
  installationId: string;
  /** github_repos.id (our row id). */
  repoRowId: string;
  /** GitHub's numeric repository id, as a string. */
  githubRepoId: string;
  fullName: string;
}

/** A random positive id that fits bigint and a JS safe integer (48 bits). */
export function randomGithubId(): string {
  return String(randomBytes(6).readUIntBE(0, 6) + 1);
}

/**
 * Commits one installation and one repo for `org`. Runs as audit_migrator (which owns the tables);
 * FORCE RLS still applies to it, so the tenant GUCs are set the way the app would.
 */
export async function seedGithub(org: SeededOrg, label: string): Promise<SeededGithub> {
  const installationId = randomGithubId();
  const githubRepoId = randomGithubId();
  const fullName = `iso-${label}/repo-${randomBytes(4).toString('hex')}`;
  const client = await migratorPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [
      org.orgId,
      org.userId,
    ]);
    const inst = await client.query(
      `insert into github_installations (org_id, installation_id, account_login, account_type, repository_selection, permissions)
       values ($1, $2::bigint, $3, 'Organization', 'selected', '{"contents":"read","metadata":"read","pullRequests":"none"}'::jsonb)
       returning id`,
      [org.orgId, installationId, `iso-${label}-account`],
    );
    const repo = await client.query(
      `insert into github_repos (org_id, installation_row_id, github_repo_id, full_name, default_branch, private)
       values ($1, $2, $3::bigint, $4, 'main', true)
       returning id`,
      [org.orgId, inst.rows[0].id, githubRepoId, fullName],
    );
    await client.query('COMMIT');
    return {
      installationRowId: inst.rows[0].id as string,
      installationId,
      repoRowId: repo.rows[0].id as string,
      githubRepoId,
      fullName,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Best-effort removal of webhook-delivery ids a test created. The table has no privileges for audit_app, so this
 * runs as the owner. Never throws: leftover rows with random ids are harmless.
 */
export async function cleanupDeliveries(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await migratorPool.query('delete from github_webhook_deliveries where delivery_id = any($1::text[])', [ids]);
  } catch {
    /* ignore: see above */
  }
}
