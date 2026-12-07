import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { OidcClient } from './oidc-client';
import { SsoConfigService } from './sso-config.service';
import { openClientSecret } from './sso-crypto';
import { SsoError } from './sso-error';
import { FAKE_KEY, FAKE_KEY_B64, ORG, OWNER, fakeDb, type Route } from '../rbac/test-support';

// Configuration service with a scripted DB and a stubbed OidcClient. No network. Written, not run.

const ISS = 'https://idp.example.test';
const NOW = new Date('2026-01-01T00:00:00Z');
const row = (o: Record<string, unknown> = {}) => ({
  issuer: ISS,
  client_id: 'cid',
  authorization_endpoint: `${ISS}/authorize`,
  token_endpoint: `${ISS}/token`,
  jwks_uri: `${ISS}/jwks`,
  allowed_domains: ['example.com'],
  jit_enabled: true,
  accept_idp_mfa: false,
  enabled: true,
  enforce_sso: false,
  verified_at: null as Date | null,
  updated_at: NOW,
  ...o,
});
const endpoints = { issuer: ISS, authorizationEndpoint: `${ISS}/authorize`, tokenEndpoint: `${ISS}/token`, jwksUri: `${ISS}/jwks`, tokenAuthMethod: 'client_secret_basic' as const };
const input = { issuer: ISS, clientId: 'cid', clientSecret: 'fake-super-secret-value', allowedDomains: ['example.com'], jitEnabled: true, acceptIdpMfa: false, enabled: true };

function build(prev: ReturnType<typeof row> | null, extra: Route[] = [], role: 'owner' | 'member' = 'owner', discover: () => Promise<unknown> = async () => endpoints) {
  const { db, calls } = fakeDb([
    ...extra, // first match wins: per-test routes must be able to override the defaults (the plain-SELECT default also matches DELETE ... WHERE org_id)
    [/FROM org_sso_config WHERE org_id = \$1::uuid FOR UPDATE/, () => ({ rows: prev ? [prev] : [] })],
    // Plain SELECT (get, and the read-back after a write). After a write a row exists, so default to one.
    [/FROM org_sso_config WHERE org_id = \$1::uuid$/, () => ({ rows: [prev ?? row()] })],
    [/FROM org_members WHERE org_id/, { rows: [{ role }] }],
  ]);
  const config = { get: (k: string) => ({ SSO_ENCRYPTION_KEY: FAKE_KEY_B64, API_PUBLIC_URL: 'https://api.example.test' })[k] };
  const oidc = { discover: jest.fn(discover) } as unknown as OidcClient;
  return { svc: new SsoConfigService(db as never, config as never, oidc), calls, oidc };
}
const sqlOf = (calls: { sql: string; params: unknown[] }[], re: RegExp) => calls.filter((c) => re.test(c.sql));

describe('SsoConfigService.save', () => {
  it('encrypts the client secret before it reaches the database (AAD = org id) and never sends plaintext', async () => {
    const { svc, calls } = build(null);
    await svc.save({ orgId: ORG, userId: OWNER }, input);
    const ins = sqlOf(calls, /INSERT INTO org_sso_config/)[0]!;
    const blob = ins.params[3] as Buffer;
    expect(Buffer.isBuffer(blob)).toBe(true);
    expect(openClientSecret(FAKE_KEY, ORG, blob)).toBe(input.clientSecret);
    expect(blob.toString('latin1')).not.toContain(input.clientSecret);
    expect(JSON.stringify(ins.params)).not.toContain(input.clientSecret);
    expect(ins.sql).not.toContain(input.clientSecret);
  });
  it('a ciphertext copied to another organisation does not decrypt (AAD binding)', async () => {
    const { svc, calls } = build(null);
    await svc.save({ orgId: ORG, userId: OWNER }, input);
    const blob = sqlOf(calls, /INSERT INTO org_sso_config/)[0]!.params[3] as Buffer;
    expect(() => openClientSecret(FAKE_KEY, '99999999-9999-4999-8999-999999999999', blob)).toThrow();
  });
  it('the response and the audit row never contain the secret', async () => {
    const { svc, calls } = build(null);
    const dto = await svc.save({ orgId: ORG, userId: OWNER }, input);
    expect(JSON.stringify(dto)).not.toContain(input.clientSecret);
    expect(dto.hasClientSecret).toBe(true);
    expect(Object.keys(dto)).not.toContain('clientSecret');
    const audit = sqlOf(calls, /INSERT INTO audit_log/)[0]!;
    expect(audit.params[2]).toBe('sso.config_updated');
    expect(JSON.stringify(audit.params)).not.toContain(input.clientSecret);
  });
  it('discovers the issuer (SSRF-checked endpoint reads) BEFORE opening the transaction', async () => {
    const order: string[] = [];
    const { db } = fakeDb([]);
    (db.withTenant as jest.Mock).mockImplementation(async (_c: unknown, fn: (c: unknown) => unknown) => {
      order.push('tx');
      return fn({ query: async () => ({ rows: [], rowCount: 0 }) });
    });
    const oidc = { discover: jest.fn(async () => (order.push('discover'), endpoints)) } as unknown as OidcClient;
    const svc = new SsoConfigService(db as never, { get: () => FAKE_KEY_B64 } as never, oidc);
    await svc.save({ orgId: ORG, userId: OWNER }, input).catch(() => undefined);
    expect(order.slice(0, 2)).toEqual(['discover', 'tx']);
  });
  it('a failed discovery is a 400 with the stable code and no write', async () => {
    const { svc, calls } = build(null, [], 'owner', async () => {
      throw new SsoError('discovery_failed', 'issuer_mismatch');
    });
    await expect(svc.save({ orgId: ORG, userId: OWNER }, input)).rejects.toMatchObject({ response: { code: 'discovery_failed' } });
    expect(calls).toHaveLength(0);
  });
  it('first save without a secret is refused', async () => {
    const { svc } = build(null);
    const { clientSecret: _s, ...noSecret } = input;
    await expect(svc.save({ orgId: ORG, userId: OWNER }, noSecret)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('changing issuer or client id without a new secret is refused (a stored secret never moves to another IdP)', async () => {
    const { svc } = build(row({ verified_at: NOW }));
    const { clientSecret: _s, ...noSecret } = input;
    await expect(svc.save({ orgId: ORG, userId: OWNER }, { ...noSecret, clientId: 'different' })).rejects.toMatchObject({ response: { code: 'client_secret_required' } });
  });
  it('editing only domains keeps the stored secret, the verification and the enforcement', async () => {
    const { svc, calls } = build(row({ verified_at: NOW, enforce_sso: true }));
    const { clientSecret: _s, ...noSecret } = input;
    await svc.save({ orgId: ORG, userId: OWNER }, { ...noSecret, allowedDomains: ['example.com', 'example.org'] });
    expect(sqlOf(calls, /INSERT INTO org_sso_config/)).toHaveLength(0);
    const upd = sqlOf(calls, /UPDATE org_sso_config/)[0]!;
    expect(upd.params[5]).toBe(true); // enforce kept
    expect(upd.sql).not.toMatch(/verified_at/);
  });
  it('providing a new secret clears verification and enforcement (must be re-proven)', async () => {
    const { svc, calls } = build(row({ verified_at: NOW, enforce_sso: true }));
    await svc.save({ orgId: ORG, userId: OWNER }, input);
    const ins = sqlOf(calls, /INSERT INTO org_sso_config/)[0]!;
    expect(ins.sql).toMatch(/enforce_sso = false, verified_at = NULL/);
    const audit = sqlOf(calls, /INSERT INTO audit_log/)[0]!;
    expect(JSON.parse(audit.params[6] as string)).toMatchObject({ credentialsChanged: true, enforcementCleared: true });
  });
  it('disabling SSO while enforced drops enforcement (never leaves password sign-in off with SSO off)', async () => {
    const { svc, calls } = build(row({ verified_at: NOW, enforce_sso: true }));
    const { clientSecret: _s, ...noSecret } = input;
    await svc.save({ orgId: ORG, userId: OWNER }, { ...noSecret, enabled: false });
    expect(sqlOf(calls, /UPDATE org_sso_config/)[0]!.params[5]).toBe(false);
  });
});

describe('SsoConfigService.setEnforce', () => {
  it('only an owner (live membership), even if a custom role somehow reached the route', async () => {
    const { svc, calls } = build(row({ verified_at: NOW }), [], 'member');
    await expect(svc.setEnforce({ orgId: ORG, userId: OWNER }, true)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sqlOf(calls, /UPDATE org_sso_config/)).toHaveLength(0);
  });
  it('refuses to enforce before a real test sign-in succeeded (lock-out guard)', async () => {
    const { svc, calls } = build(row({ verified_at: null }));
    await expect(svc.setEnforce({ orgId: ORG, userId: OWNER }, true)).rejects.toMatchObject({ response: { code: 'verify_first' } });
    expect(sqlOf(calls, /UPDATE org_sso_config/)).toHaveLength(0);
  });
  it('refuses to enforce when SSO is not enabled', async () => {
    const { svc } = build(row({ verified_at: NOW, enabled: false }));
    await expect(svc.setEnforce({ orgId: ORG, userId: OWNER }, true)).rejects.toBeInstanceOf(ConflictException);
  });
  it('enforces after verification and audits it; removing enforcement needs no verification', async () => {
    const on = build(row({ verified_at: NOW }));
    await on.svc.setEnforce({ orgId: ORG, userId: OWNER }, true);
    expect(sqlOf(on.calls, /INSERT INTO audit_log/)[0]!.params[2]).toBe('sso.enforced');
    const off = build(row({ verified_at: null, enforce_sso: true }));
    await off.svc.setEnforce({ orgId: ORG, userId: OWNER }, false);
    expect(sqlOf(off.calls, /INSERT INTO audit_log/)[0]!.params[2]).toBe('sso.enforcement_removed');
  });
  it('no configuration at all: 400', async () => {
    const { svc } = build(null);
    await expect(svc.setEnforce({ orgId: ORG, userId: OWNER }, true)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('SsoConfigService.remove', () => {
  it('deletes and audits; a second removal is a silent no-op with no audit row', async () => {
    const del = build(row(), [[/DELETE FROM org_sso_config/, { rows: [], rowCount: 1 }]]);
    await del.svc.remove({ orgId: ORG, userId: OWNER });
    expect(sqlOf(del.calls, /INSERT INTO audit_log/)[0]!.params[2]).toBe('sso.config_removed');
    const none = build(null, [[/DELETE FROM org_sso_config/, { rows: [], rowCount: 0 }]]);
    await none.svc.remove({ orgId: ORG, userId: OWNER });
    expect(sqlOf(none.calls, /INSERT INTO audit_log/)).toHaveLength(0);
  });
});
