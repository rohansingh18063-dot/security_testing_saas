import { WRITE_ACK_VERSION } from '@audit/shared';
import type { AuthUser } from '../auth';
import { GithubWriteOptInService } from './github-write-optin.service';

// Written, not run. Fakes only.
const ORG = '11111111-1111-4111-8111-111111111111';
const INST = '22222222-2222-4222-8222-222222222222';
const OWNER_ID = '33333333-3333-4333-8333-333333333333';
const owner: AuthUser = { userId: OWNER_ID, orgId: ORG, role: 'owner', sessionId: 's' };
const member: AuthUser = { userId: '44444444-4444-4444-8444-444444444444', orgId: ORG, role: 'member', sessionId: 's' };

const saved = process.env.FEATURE_REMEDIATION_WRITE_ENABLED;
beforeEach(() => {
  process.env.FEATURE_REMEDIATION_WRITE_ENABLED = 'true';
});
afterAll(() => {
  if (saved === undefined) delete process.env.FEATURE_REMEDIATION_WRITE_ENABLED;
  else process.env.FEATURE_REMEDIATION_WRITE_ENABLED = saved;
});

function make(opts: { events?: { event: string; ack_version?: string | null }[]; perms?: Record<string, string>; suspended?: boolean } = {}) {
  const events = [...(opts.events ?? [])];
  const inserts: unknown[][] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM github_installations')) {
        return { rows: [{ id: INST, installation_id: '4242', account_login: 'octo-org', account_type: 'Organization', suspended_at: opts.suspended ? new Date() : null }] };
      }
      if (sql.includes('FROM github_write_optin_events')) {
        const last = events[events.length - 1];
        return { rows: last ? [{ event: last.event, actor_user_id: OWNER_ID, ack_version: last.ack_version ?? null, created_at: new Date('2026-12-01T10:00:00Z') }] : [] };
      }
      if (sql.includes('INSERT INTO github_write_optin_events')) {
        inserts.push(params);
        events.push({ event: sql.includes("'requested'") ? 'requested' : sql.includes("'activated'") ? 'activated' : 'revoked', ack_version: (params[3] as string) ?? null });
      }
      return { rows: [] };
    },
  };
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)) };
  const app = { getInstallation: jest.fn(async () => ({ permissions: opts.perms ?? { contents: 'read', metadata: 'read', pull_requests: 'read' } })) };
  return { svc: new GithubWriteOptInService(db as never, app as never), inserts, events, app, db, client };
}

describe('GithubWriteOptInService', () => {
  it('only an owner can request, confirm or revoke', async () => {
    const t = make();
    await expect(t.svc.request(member, { installationId: INST, acknowledged: true, ackVersion: WRITE_ACK_VERSION })).rejects.toMatchObject({ code: 'forbidden_role' });
    await expect(t.svc.confirm(member, INST)).rejects.toMatchObject({ code: 'forbidden_role' });
    await expect(t.svc.revoke(member, INST)).rejects.toMatchObject({ code: 'forbidden_role' });
    expect(t.inserts).toHaveLength(0);
  });
  it('request/confirm are refused while the platform flag is off; revoke still works', async () => {
    process.env.FEATURE_REMEDIATION_WRITE_ENABLED = 'false';
    const t = make({ events: [{ event: 'activated', ack_version: WRITE_ACK_VERSION }] });
    await expect(t.svc.request(owner, { installationId: INST, acknowledged: true, ackVersion: WRITE_ACK_VERSION })).rejects.toMatchObject({ code: 'feature_disabled' });
    await expect(t.svc.confirm(owner, INST)).rejects.toMatchObject({ code: 'feature_disabled' });
    const s = await t.svc.revoke(owner, INST);
    expect(s.state).toBe('disabled_by_platform');
    expect(t.inserts).toHaveLength(1);
  });
  it('request records who and which acknowledgement version, and grants nothing by itself', async () => {
    const t = make({ perms: { contents: 'write', metadata: 'read', pull_requests: 'write' } });
    const s = await t.svc.request(owner, { installationId: INST, acknowledged: true, ackVersion: WRITE_ACK_VERSION });
    expect(t.inserts[0]).toEqual([ORG, INST, OWNER_ID, WRITE_ACK_VERSION]);
    expect(s.state).toBe('requested'); // not active until the owner confirms
    expect(s.upgradeUrl).toBe('https://github.com/organizations/octo-org/settings/installations/4242');
  });
  it('confirm needs GitHub to report write on BOTH contents and pull requests', async () => {
    for (const perms of [
      { contents: 'read', pull_requests: 'read' },
      { contents: 'write', pull_requests: 'read' },
      { contents: 'read', pull_requests: 'write' },
    ]) {
      const t = make({ events: [{ event: 'requested', ack_version: WRITE_ACK_VERSION }], perms });
      await expect(t.svc.confirm(owner, INST)).rejects.toMatchObject({ code: 'github_permission_missing' });
      expect(t.inserts).toHaveLength(0);
    }
    const ok = make({ events: [{ event: 'requested', ack_version: WRITE_ACK_VERSION }], perms: { contents: 'write', pull_requests: 'write' } });
    expect((await ok.svc.confirm(owner, INST)).state).toBe('active');
  });
  it('confirm without a prior request is refused', async () => {
    const t = make({ perms: { contents: 'write', pull_requests: 'write' } });
    await expect(t.svc.confirm(owner, INST)).rejects.toMatchObject({ code: 'not_opted_in' });
  });
  it('an active opt-in turns into permission_missing when GitHub downgrades the app (live check, not cached)', async () => {
    const t = make({ events: [{ event: 'activated', ack_version: WRITE_ACK_VERSION }], perms: { contents: 'read', pull_requests: 'read' } });
    expect((await t.svc.status(owner, INST)).state).toBe('permission_missing');
  });
  it('an outdated acknowledgement version is refused', async () => {
    const t = make();
    await expect(t.svc.request(owner, { installationId: INST, acknowledged: true, ackVersion: 'old' as never })).rejects.toMatchObject({ response: { code: 'ack_outdated' } });
  });
  it('revoke is idempotent and the next status is revoked', async () => {
    const t = make({ events: [{ event: 'activated', ack_version: WRITE_ACK_VERSION }] });
    expect((await t.svc.revoke(owner, INST)).state).toBe('revoked');
    await t.svc.revoke(owner, INST);
    expect(t.inserts).toHaveLength(1);
  });
  it('delivery gate part 1: not opted in, revoked or only requested are refused; suspended is refused', async () => {
    for (const events of [[], [{ event: 'requested' }], [{ event: 'activated' }, { event: 'revoked' }]]) {
      const t = make({ events });
      await expect(t.svc.assertOptedIn(t.client as never, ORG, INST)).rejects.toMatchObject({ code: 'not_opted_in' });
    }
    const s = make({ events: [{ event: 'activated' }], suspended: true });
    await expect(s.svc.assertOptedIn(s.client as never, ORG, INST)).rejects.toMatchObject({ code: 'installation_suspended' });
    const ok = make({ events: [{ event: 'activated' }] });
    await expect(ok.svc.assertOptedIn(ok.client as never, ORG, INST)).resolves.toEqual({ githubInstallationId: '4242' });
  });
  it('delivery gate part 2 refuses when GitHub no longer reports write', async () => {
    const t = make({ perms: { contents: 'write', pull_requests: 'read' } });
    await expect(t.svc.assertLiveWrite('4242')).rejects.toMatchObject({ code: 'github_permission_missing' });
    const ok = make({ perms: { contents: 'write', pull_requests: 'write' } });
    await expect(ok.svc.assertLiveWrite('4242')).resolves.toBeUndefined();
  });
});
