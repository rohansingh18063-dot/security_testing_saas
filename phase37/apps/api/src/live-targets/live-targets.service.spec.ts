import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { G5_ACK_VERSION } from '@audit/shared';
import type { AuthUser } from '../auth';
import { KillSwitchService } from './kill-switch.service';
import { LiveAuditService } from './live-audit.service';
import { effectiveTargetStatus } from './live-guard.service';
import { LiveTargetsService } from './live-targets.service';
import type { LiveTargetsRepo } from './live-targets.repo';
import { OwnershipService } from './ownership.service';
import { FakeDns, FakeRepo, fakeDb, makeTarget, ORG, withLiveEnv } from './test-support';

const env = withLiveEnv();
const owner = { orgId: ORG, userId: '22222222-2222-4222-8222-222222222222', role: 'owner', sessionId: 's' } as unknown as AuthUser;
const member = { ...owner, role: 'member' } as unknown as AuthUser;

function setup(dns = new FakeDns()) {
  const repo = new FakeRepo();
  repo.settings = null;
  repo.acks.clear();
  const db = fakeDb();
  const asRepo = repo as unknown as LiveTargetsRepo;
  const audit = new LiveAuditService(db as never, asRepo);
  const kill = new KillSwitchService(db as never, asRepo);
  const ownership = new OwnershipService(db as never, asRepo, audit, dns, { getOnce: jest.fn() });
  return { repo, svc: new LiveTargetsService(db as never, asRepo, kill, audit, ownership, dns) };
}

beforeEach(() => env.enable());
afterEach(() => env.restore());

describe('LiveTargetsService.create', () => {
  it('creates a pending target with a challenge for a public host', async () => {
    const { svc } = setup();
    const r = await svc.create(owner, 'https://Shop.Example-Customer.com/path');
    expect(r.target).toMatchObject({ host: 'shop.example-customer.com', status: 'pending_verification', port: 443 });
    expect(r.challenge.dnsTxt.name).toBe('_audit-verify.shop.example-customer.com');
    expect(r.challenge.wellKnownFile.body).toHaveLength(43);
  });

  it('rejects private, loopback, metadata and internal targets with plain-language copy and an audit row', async () => {
    for (const u of ['http://localhost', 'http://169.254.169.254/', 'https://db.internal', 'http://10.0.0.1']) {
      const { svc, repo } = setup();
      await expect(svc.create(owner, u)).rejects.toBeInstanceOf(BadRequestException);
      expect(repo.targets.size).toBe(0);
      expect(repo.audits).toContainEqual(expect.objectContaining({ action: 'target_created', outcome: 'refused' }));
    }
  });

  it('rejects a public-looking name that resolves to a private address', async () => {
    const { svc, repo } = setup(new FakeDns([[{ address: '192.168.1.10', family: 4 }]]));
    await expect(svc.create(owner, 'https://sneaky.example-customer.com')).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.targets.size).toBe(0);
  });

  it('is owner-only', async () => {
    const { svc } = setup();
    await expect(svc.create(member, 'https://shop.example-customer.com')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('LiveTargetsService opt-in and kill switch permissions', () => {
  it('opt-in needs an owner AND explicit confirmation of the CURRENT terms, and records an acknowledgement', async () => {
    const { svc, repo } = setup();
    await expect(svc.setOptIn(member, true, G5_ACK_VERSION, true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.setOptIn(owner, true, G5_ACK_VERSION, false)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setOptIn(owner, true, 'stale-version', true)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.acks.size).toBe(0);

    await svc.setOptIn(owner, true, G5_ACK_VERSION, true);
    expect(repo.settings!.liveOptIn).toBe(true);
    expect(repo.acks.size).toBe(1);
    expect(repo.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['g5_acknowledged', 'opt_in_enabled']));
  });

  it('a member can switch the org kill switch ON but only an owner can switch it OFF', async () => {
    const { svc, repo } = setup();
    repo.settings = { orgId: ORG, liveOptIn: true, killActive: false, killReason: null, capsOverride: {} };
    await svc.setOrgKill(member, true, 'something looks wrong');
    expect(repo.settings.killActive).toBe(true);
    await expect(svc.setOrgKill(member, false)).rejects.toBeInstanceOf(ForbiddenException);
    await svc.setOrgKill(owner, false);
    expect(repo.settings.killActive).toBe(false);
  });

});

describe('effectiveTargetStatus', () => {
  it('reports a verified target as expired once its TTL passed, whatever the stored status says', () => {
    const t = makeTarget({ status: 'verified', verificationExpiresAt: new Date(0) });
    expect(effectiveTargetStatus(t, new Date())).toBe('expired');
    expect(effectiveTargetStatus(makeTarget(), new Date('2026-12-02T00:00:00Z'))).toBe('verified');
    expect(effectiveTargetStatus(makeTarget({ verificationExpiresAt: null }), new Date())).toBe('expired');
  });
});
