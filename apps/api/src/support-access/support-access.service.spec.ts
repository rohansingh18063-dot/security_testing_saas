import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CreateSupportGrantRequestSchema, SUPPORT_GRANT_MAX_HOURS, SUPPORT_SCOPES } from '@audit/shared';
import { PERMISSIONS_KEY } from '../auth/permission-metadata';
import { SupportAccessController } from './support-access.controller';
import { SupportAccessService } from './support-access.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const GRANT = '33333333-3333-4333-8333-333333333333';
const user = { userId: USER, orgId: ORG, role: 'owner' as const, sessionId: 's' };

function makeDb(handlers: Record<string, (p: unknown[]) => { rows: unknown[] }> = {}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    for (const [needle, fn] of Object.entries(handlers)) if (sql.includes(needle)) return fn(params);
    return { rows: [] };
  });
  const db = {
    withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })),
    withoutTenant: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn({ query })),
  };
  return { db, calls };
}

const grantRow = {
  id: GRANT, scopes: ['audit_log_read'], reason: 'ticket 123 login failing', ticket_ref: null, staff_id: null,
  created_at: new Date('2026-12-01T00:00:00Z'), expires_at: new Date('2026-12-02T00:00:00Z'), revoked_at: null, state: 'active',
};

describe('request schema', () => {
  const ok = { scopes: ['audit_log_read'], reason: 'login failing, ticket 123' };
  it('defaults to 24 hours and caps at 7 days', () => {
    expect(CreateSupportGrantRequestSchema.parse(ok).hours).toBe(24);
    expect(CreateSupportGrantRequestSchema.safeParse({ ...ok, hours: SUPPORT_GRANT_MAX_HOURS + 1 }).success).toBe(false);
    expect(CreateSupportGrantRequestSchema.safeParse({ ...ok, hours: 0 }).success).toBe(false);
  });
  it('offers no scope for source code or secrets, and rejects such scopes', () => {
    expect(SUPPORT_SCOPES.join(',')).not.toMatch(/source|code|secret|report/);
    expect(CreateSupportGrantRequestSchema.safeParse({ ...ok, scopes: ['source_code'] }).success).toBe(false);
    expect(CreateSupportGrantRequestSchema.safeParse({ ...ok, scopes: [] }).success).toBe(false);
  });
});

describe('customer side', () => {
  it('createGrant runs in the tenant context with bound parameters and writes an audit_log row without the reason text', async () => {
    const m = makeDb({ 'INSERT INTO support_access_grants': () => ({ rows: [grantRow] }) });
    const dto = await new SupportAccessService(m.db as never).createGrant(user, { scopes: ['audit_log_read'], hours: 24, reason: grantRow.reason });
    expect(m.db.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    expect(dto.state).toBe('active');
    const log = m.calls.find((c) => c.sql.includes('INSERT INTO audit_log'))!;
    expect(JSON.stringify(log.params)).not.toContain(grantRow.reason);
    expect(m.calls.every((c) => !c.sql.includes(grantRow.reason))).toBe(true);
  });

  it('revokeGrant: 404 when not visible (other tenant / unknown), 409 when already revoked', async () => {
    await expect(new SupportAccessService(makeDb().db as never).revokeGrant(user, GRANT)).rejects.toBeInstanceOf(NotFoundException);
    const m = makeDb({ 'SELECT revoked_at': () => ({ rows: [{ revoked_at: new Date() }] }) });
    await expect(new SupportAccessService(m.db as never).revokeGrant(user, GRANT)).rejects.toBeInstanceOf(ConflictException);
    expect(m.calls.some((c) => c.sql.includes('UPDATE support_access_grants'))).toBe(false);
  });

  it('every customer route requires the owner-only support_access.manage permission (members get 403)', () => {
    const reflector = new Reflector();
    expect(reflector.get(PERMISSIONS_KEY, SupportAccessController)).toEqual(['support_access.manage']);
  });
});

describe('staff gate', () => {
  it('denied: throws 403 with a fixed message and never reads audit data', async () => {
    const m = makeDb({ 'support_access_authorize': () => ({ rows: [{ allowed: false, grant_id: null, reason: 'no_active_grant' }] }) });
    const svc = new SupportAccessService(m.db as never);
    await expect(svc.readAuditLog('alice', ORG, 50)).rejects.toThrow(ForbiddenException);
    expect(m.calls.some((c) => c.sql.includes('support_read_audit_log'))).toBe(false);
  });

  it('allowed: authorizes first (which logs), then reads through the DB function; metadata columns only', async () => {
    const m = makeDb({
      'support_access_authorize': () => ({ rows: [{ allowed: true, grant_id: GRANT, reason: null }] }),
      'support_read_audit_log': () => ({ rows: [{ id: GRANT, action: 'auth.login', actor_type: 'user', resource_type: null, resource_id: null, created_at: new Date('2026-12-01T00:00:00Z') }] }),
    });
    const out = await new SupportAccessService(m.db as never).readAuditLog('alice', ORG, 50);
    expect(m.calls[0]!.sql).toContain('support_access_authorize');
    expect(m.calls[1]!.sql).toContain('support_read_audit_log');
    expect(Object.keys(out[0]!).sort()).toEqual(['action', 'actorType', 'createdAt', 'id', 'resourceId', 'resourceType']);
  });

  it('authorize passes scope and action as bound parameters', async () => {
    const m = makeDb({ 'support_access_authorize': () => ({ rows: [{ allowed: true, grant_id: GRANT, reason: null }] }) });
    await new SupportAccessService(m.db as never).authorize(ORG, 'alice', 'audit_metadata', 'view_runs');
    expect(m.calls[0]!.params).toEqual([ORG, 'alice', 'audit_metadata', 'view_runs', null, null]);
  });
});

// DB-level expectations for 0034 (to run in the existing tests/ integration harness against real Postgres; written, not run):
//  - as audit_app in withTenant(orgA): INSERT grant with expires_at = now()+8 days  -> check violation (7 day cap).
//  - INSERT grant with scopes ['source_code']                                   -> check violation (allow-list).
//  - support_access_authorize(orgA, 'alice', 'audit_log_read', ...) with no grant   -> allowed=false, and one denied row in
//    support_access_actions + one 'support_access.denied' audit_log row (denial is committed, not rolled back).
//  - grant created with expires_at in the past is impossible (CHECK expires_at > created_at); to test expiry, insert a grant
//    as audit_migrator with created_at = now()-2h, expires_at = now()-1h -> authorize returns allowed=false (no_active_grant).
//  - UPDATE support_access_grants SET expires_at = ... (any column other than revoked_*)  -> restrict_violation (23001).
//  - revoke twice -> second UPDATE raises 23001; DELETE on grants / actions / status_incident_updates / compliance_evidence -> 23001.
//  - orgB tenant context cannot SELECT orgA grants or actions (RLS); audit_app cannot INSERT into support_access_actions.
//  - after revoke, support_access_authorize returns allowed=false on the very next call.
