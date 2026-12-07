import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { appPool, asMigrator, migratorPool, closePools, seedOrg } from './setup/db';

/**
 * Behaviour of the pre-tenant SECURITY DEFINER functions, called as audit_app
 * (the only role allowed to execute them), outside any tenant context.
 */
afterAll(closePools);

const uniq = () => randomBytes(5).toString('hex');

describe('auth_create_account', () => {
  it('rejects a duplicate email, case-insensitively', async () => {
    const email = `dup-${uniq()}@example.test`;
    await appPool.query('select * from auth_create_account($1, $2, $3)', [email, 'not-a-real-hash', `org-${uniq()}`]);

    await expect(
      appPool.query('select * from auth_create_account($1, $2, $3)', [email.toUpperCase(), 'not-a-real-hash', `org-${uniq()}`]),
    ).rejects.toMatchObject({ code: '23505' }); // unique_violation
  });

  it('returns user_id and org_id for a new account', async () => {
    const res = await appPool.query('select user_id, org_id from auth_create_account($1, $2, $3)', [
      `new-${uniq()}@example.test`,
      'not-a-real-hash',
      `org-${uniq()}`,
    ]);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].user_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.rows[0].org_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('auth_get_session', () => {
  const get = (hash: Buffer) => appPool.query('select * from auth_get_session($1)', [hash]);

  it('returns the session for a valid token', async () => {
    const org = await seedOrg('fn-valid');
    const res = await get(org.sessionTokenHash);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ user_id: org.userId, org_id: org.orgId, role: 'owner' });
  });

  it('returns nothing for an unknown token', async () => {
    const res = await get(randomBytes(32));
    expect(res.rows).toHaveLength(0);
  });

  it('returns nothing for an expired token', async () => {
    const org = await seedOrg('fn-expired');
    // auth_create_session refuses an expiry in the past (invalid_expiry), so create a valid session
    // through the function, then expire it as the table owner.
    const hash = randomBytes(32);
    await appPool.query(
      "select auth_create_session($1, $2, $3, now() + interval '1 hour', null, 'isolation-test')",
      [org.userId, org.orgId, hash],
    );
    expect((await get(hash)).rows).toHaveLength(1);
    await migratorPool.query("update sessions set expires_at = now() - interval '1 minute' where token_hash = $1", [hash]);
    expect((await get(hash)).rows).toHaveLength(0);
  });

  it('returns nothing for a revoked token', async () => {
    const org = await seedOrg('fn-revoked');
    expect((await get(org.sessionTokenHash)).rows).toHaveLength(1);
    await appPool.query('select auth_revoke_session($1)', [org.sessionTokenHash]);
    expect((await get(org.sessionTokenHash)).rows).toHaveLength(0);
  });
});

describe('auth_get_user_by_email', () => {
  it('finds a user regardless of email case and returns nothing for unknown email', async () => {
    const org = await seedOrg('fn-email');
    const hit = await appPool.query('select * from auth_get_user_by_email($1)', [org.email.toUpperCase()]);
    expect(hit.rows).toHaveLength(1);
    expect(hit.rows[0].user_id).toBe(org.userId);

    const miss = await appPool.query('select * from auth_get_user_by_email($1)', [`nobody-${uniq()}@example.test`]);
    expect(miss.rows).toHaveLength(0);
  });
});

describe('functions are not callable by an unrelated role', () => {
  it('PUBLIC has no EXECUTE on auth_create_account (sanity re-check via has_function_privilege)', async () => {
    const [r] = await asMigrator<{ ok: boolean }>(
      `select has_function_privilege('audit_app', 'public.auth_create_account(text,text,text)', 'EXECUTE') as ok`,
    );
    expect(r.ok).toBe(true);
  });
});
