import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Structural checks of migration 0031 (no database needed): the security properties that must never be
// edited away by accident. Behavioural SQL tests need a live Postgres and belong to the integration suite
// (TODO: add to tests/rls once the integrator wires 0031 into the isolation matrix). Written, not run.

const sql = readFileSync(join(__dirname, '../../db/migrations/0031_sso_mfa_rbac.sql'), 'utf8');
const TENANT_TABLES = ['org_roles', 'org_sso_config', 'org_sso_identities', 'org_mfa_policy'];
const ALL_TABLES = [...TENANT_TABLES, 'sso_login_states'];

describe('migration 0031: row level security', () => {
  it.each(ALL_TABLES)('%s has RLS enabled AND forced', (t) => {
    expect(sql).toMatch(new RegExp(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`));
    expect(sql).toMatch(new RegExp(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY;`));
  });
  it.each(TENANT_TABLES)('%s has a tenant policy with USING and WITH CHECK on app.current_org_id', (t) => {
    const re = new RegExp(`CREATE POLICY tenant_isolation ON ${t} TO audit_app\\s+USING\\s+\\(org_id = nullif\\(current_setting\\('app\\.current_org_id', true\\), ''\\)::uuid\\)\\s+WITH CHECK\\s+\\(org_id = nullif\\(current_setting\\('app\\.current_org_id', true\\), ''\\)::uuid\\);`);
    expect(sql).toMatch(re);
  });
  it.each(ALL_TABLES)('%s has the migrator_all policy and revokes default grants first', (t) => {
    expect(sql).toMatch(new RegExp(`CREATE POLICY migrator_all ON ${t} TO audit_migrator USING \\(true\\) WITH CHECK \\(true\\);`));
    expect(sql).toMatch(new RegExp(`REVOKE ALL ON ${t} FROM audit_app;`));
  });
});

describe('migration 0031: least privilege', () => {
  const grants = (t: string) => [...sql.matchAll(new RegExp(`GRANT ([A-Z, ]+) ON ${t} TO audit_app;`, 'g'))].map((m) => m[1]);

  it('sso_login_states: audit_app has NO table grants (definer functions only)', () => {
    expect(grants('sso_login_states')).toEqual([]);
  });
  it('org_sso_identities: audit_app may only read and unlink; rows are created by definer functions', () => {
    expect(grants('org_sso_identities')).toEqual(['SELECT, DELETE']);
  });
  it('org_mfa_policy cannot be deleted by the app (policy history stays)', () => {
    expect(grants('org_mfa_policy')).toEqual(['SELECT, INSERT, UPDATE']);
  });
  it('does not touch audit_log grants (stays append-only)', () => {
    expect(sql).not.toMatch(/GRANT [A-Z, ]*(UPDATE|DELETE)[A-Z, ]* ON audit_log/);
    expect(sql).not.toMatch(/ALTER TABLE audit_log/);
  });
});

describe('migration 0031: secrets', () => {
  it('stores the client secret only as ciphertext (bytea named *_enc), never a plaintext column', () => {
    expect(sql).toMatch(/client_secret_enc\s+bytea NOT NULL/);
    expect(sql).not.toMatch(/\bclient_secret\s+text/i);
    expect(sql).toMatch(/secrets_enc\s+bytea NOT NULL/);
  });
  it('login state keeps only the SHA-256 of the state value', () => {
    expect(sql).toMatch(/state_hash\s+bytea PRIMARY KEY CHECK \(octet_length\(state_hash\) = 32\)/);
  });
});

describe('migration 0031: invariants enforced in the schema', () => {
  it('password sign-in can only be disabled by a verified, enabled configuration', () => {
    expect(sql).toMatch(/CONSTRAINT org_sso_enforce_needs_verified CHECK \(NOT enforce_sso OR \(enabled AND verified_at IS NOT NULL\)\)/);
  });
  it('requiring MFA always has a start time and a grace end', () => {
    expect(sql).toMatch(/CHECK \(NOT required OR \(enforced_since IS NOT NULL AND grace_ends_at IS NOT NULL\)\)/);
  });
  it('only HTTPS endpoints can be stored', () => {
    for (const col of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
      expect(sql).toMatch(new RegExp(`${col}\\s+text NOT NULL CHECK \\(${col} LIKE 'https://%'`));
    }
  });
  it('a custom role is pinned to the same org and only the member base role may carry one', () => {
    expect(sql).toMatch(/FOREIGN KEY \(org_id, custom_role_id\) REFERENCES org_roles \(org_id, id\) ON DELETE RESTRICT/);
    expect(sql).toMatch(/CHECK \(custom_role_id IS NULL OR role = 'member'\)/);
  });
  it('last-owner trigger exists, locks the owner rows, and fires on UPDATE of role and on DELETE', () => {
    expect(sql).toMatch(/CREATE TRIGGER org_members_guard_last_owner\s+BEFORE UPDATE OF role OR DELETE ON org_members/);
    expect(sql).toMatch(/role = 'owner' FOR UPDATE/);
    expect(sql).toMatch(/RAISE EXCEPTION 'last_owner'/);
  });
  it('owner-grant backstop: the app role needs an existing owner as current user to create an owner', () => {
    expect(sql).toMatch(/CREATE TRIGGER org_members_guard_owner_grant\s+BEFORE INSERT OR UPDATE OF role ON org_members/);
    expect(sql).toMatch(/current_user = 'audit_app'/);
    expect(sql).toMatch(/RAISE EXCEPTION 'owner_required'/);
  });
  it('one identity per (org, issuer, subject) and per (org, user)', () => {
    expect(sql).toMatch(/UNIQUE \(org_id, issuer, subject\)/);
    expect(sql).toMatch(/UNIQUE \(org_id, user_id\)/);
  });
});

describe('migration 0031: definer functions', () => {
  const definers = [...sql.matchAll(/CREATE OR REPLACE FUNCTION (\w+)\(([^)]*)\)[\s\S]*?\n\$\$;/g)].map((m) => ({ name: m[1]!, body: m[0]! }));
  const callable = definers.filter((d) => /SECURITY DEFINER/.test(d.body) && !/RETURNS trigger/.test(d.body));

  it('finds the expected set of functions', () => {
    expect(callable.map((d) => d.name).sort()).toEqual(
      ['auth_login_policy', 'sso_audit', 'sso_complete_login', 'sso_link_for_verification', 'sso_login_config', 'sso_org_by_slug', 'sso_state_consume', 'sso_state_create'].sort(),
    );
  });
  it.each(['auth_login_policy', 'sso_audit', 'sso_complete_login', 'sso_link_for_verification', 'sso_login_config', 'sso_org_by_slug', 'sso_state_consume', 'sso_state_create'])(
    '%s fixes its search_path, revokes PUBLIC and grants only audit_app',
    (name) => {
      const f = callable.find((d) => d.name === name)!;
      expect(f.body).toMatch(/SET search_path = pg_catalog, public/);
      expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${name}\\([^)]*\\) FROM PUBLIC;`));
      expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${name}\\([^)]*\\) TO audit_app;`));
    },
  );
  it('every table reference inside definer functions is schema-qualified', () => {
    for (const f of callable) {
      const bad = [...f.body.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|DELETE FROM)\s+(?!public\.|pg_catalog\.)(users|org_members|org_sso_config|org_sso_identities|org_mfa_policy|organizations|audit_log|sso_login_states)\b/g)];
      // 'INTO v_x' variable targets do not match the table list; any hit here is an unqualified table.
      expect(bad.map((m) => m[0])).toEqual([]);
    }
  });
  it('SSO account takeover rules are present: no user claim by email outside the org, JIT only as member', () => {
    const f = callable.find((d) => d.name === 'sso_complete_login')!.body;
    expect(f).toMatch(/RAISE EXCEPTION 'account_exists_elsewhere'/);
    expect(f).toMatch(/INSERT INTO public\.org_members \(org_id, user_id, role\) VALUES \(p_org_id, v_user, 'member'\)/);
    expect(f).toMatch(/password_hash, email_verified_at\)\s+VALUES \(v_user, v_email, NULL, now\(\)\)/);
    expect(f).toMatch(/domain_not_allowed/);
    expect(f).toMatch(/p_email_verified IS NOT TRUE/);
  });
  it('sso_audit only accepts allow-listed actions', () => {
    const f = callable.find((d) => d.name === 'sso_audit')!.body;
    expect(f).toMatch(/p_action NOT IN \('sso\.login_failed', 'sso\.verify_failed'\)/);
  });
  it('state consumption is a single atomic UPDATE ... WHERE consumed_at IS NULL', () => {
    const f = callable.find((d) => d.name === 'sso_state_consume')!.body;
    expect(f).toMatch(/UPDATE public\.sso_login_states s[\s\S]*consumed_at IS NULL AND s\.expires_at > now\(\)[\s\S]*RETURNING/);
  });
});
