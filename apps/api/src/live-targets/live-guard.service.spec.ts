import { G5_ACK_VERSION, LIVE_ABUSE_LIMITS, LIVE_KIND_CAPS } from '@audit/shared';
import type { LiveAuthorizeResponse } from '@audit/shared';
import { KillSwitchService } from './kill-switch.service';
import { LiveAuditService } from './live-audit.service';
import { G5_ACK_TEXT_SHA256, LiveGuardService } from './live-guard.service';
import { LiveTargetsRepo } from './live-targets.repo';
import { FakeDns, FakeRepo, fakeDb, makeTarget, ORG, OTHER_ORG, PUBLIC_IP, TARGET_ID, withLiveEnv } from './test-support';

const env = withLiveEnv();

function setup(dnsScript?: ConstructorParameters<typeof FakeDns>[0]) {
  const repo = new FakeRepo();
  repo.targets.set(TARGET_ID, makeTarget());
  const db = fakeDb();
  const asRepo = repo as unknown as LiveTargetsRepo;
  const kill = new KillSwitchService(db as never, asRepo);
  const audit = new LiveAuditService(db as never, asRepo);
  const dns = new FakeDns(dnsScript);
  const guard = new LiveGuardService(db as never, asRepo, kill, audit, dns, repo.clock.now);
  return { repo, kill, dns, guard };
}

const req = { targetId: TARGET_ID, runKind: 'lighthouse' as const };
const reason = (r: LiveAuthorizeResponse) => (r.decision === 'refuse' ? r.reason : 'allowed');

beforeEach(() => env.enable());
afterEach(() => env.restore());

describe('LiveGuardService.authorize: the happy path', () => {
  it('allows a verified, opted-in, acknowledged target and returns a pinned IP and caps', async () => {
    const { guard, repo } = setup();
    const r = await guard.authorize(ORG, req);
    expect(r.decision).toBe('allow');
    if (r.decision !== 'allow') return;
    expect(r.pinnedIp).toBe(PUBLIC_IP);
    expect(r.caps.maxRps).toBeLessThanOrEqual(LIVE_KIND_CAPS.lighthouse.maxRps);
    expect(repo.audits.some((a) => a.action === 'run_authorized' && a.outcome === 'allowed')).toBe(true);
  });
});

describe('LiveGuardService.authorize: every gate refuses', () => {
  it('refuses everything while FEATURE_LIVE_SCAN_ENABLED is not exactly "true"', async () => {
    for (const v of [undefined, 'false', 'TRUE', '1', 'yes', '']) {
      if (v === undefined) delete process.env.FEATURE_LIVE_SCAN_ENABLED;
      else process.env.FEATURE_LIVE_SCAN_ENABLED = v;
      const { guard } = setup();
      expect(reason(await guard.authorize(ORG, req))).toBe('feature_disabled');
    }
  });

  it('refuses an UNVERIFIED target (pending, blocked, revoked)', async () => {
    for (const status of ['pending_verification', 'blocked', 'revoked'] as const) {
      const { guard, repo } = setup();
      repo.targets.set(TARGET_ID, makeTarget({ status, verifiedAt: null, verifiedMethod: null, verificationExpiresAt: null }));
      expect(reason(await guard.authorize(ORG, req))).toBe('target_not_verified');
    }
  });

  it('refuses a verified target whose re-verify TTL has passed, using the clock (not the stored status)', async () => {
    const { guard, repo } = setup();
    repo.clock.advance(31 * 86_400); // TTL is 30 days
    expect(reason(await guard.authorize(ORG, req))).toBe('verification_expired');
  });

  it('refuses when the org has not opted in, and when there is no acknowledgement of the CURRENT text', async () => {
    const a = setup();
    a.repo.settings!.liveOptIn = false;
    expect(reason(await a.guard.authorize(ORG, req))).toBe('org_not_opted_in');

    const b = setup();
    b.repo.acks.clear();
    expect(reason(await b.guard.authorize(ORG, req))).toBe('g5_not_acknowledged');

    // an ack for an OLD version (or different text hash) does not count
    const c = setup();
    c.repo.acks = new Set([`old-version:${G5_ACK_TEXT_SHA256}`, `${G5_ACK_VERSION}:${'0'.repeat(64)}`]);
    expect(reason(await c.guard.authorize(ORG, req))).toBe('g5_not_acknowledged');
  });

  it('refuses a target of another org (tenant isolation)', async () => {
    const { guard } = setup();
    expect(reason(await guard.authorize(OTHER_ORG, req))).toBe('target_not_found');
  });

  it('refuses load and ZAP runs when ownership was proven only by DNS TXT', async () => {
    const { guard, repo } = setup();
    repo.targets.set(TARGET_ID, makeTarget({ verifiedMethod: 'dns_txt' }));
    expect(reason(await guard.authorize(ORG, { ...req, runKind: 'load' }))).toBe('run_kind_not_allowed');
    expect(reason(await guard.authorize(ORG, { ...req, runKind: 'zap_baseline' }))).toBe('run_kind_not_allowed');
    expect((await guard.authorize(ORG, req)).decision).toBe('allow'); // lighthouse is fine with DNS proof
  });

  it('records every refusal in the audit trail with a fixed reason code', async () => {
    const { guard, repo } = setup();
    repo.settings!.liveOptIn = false;
    await guard.authorize(ORG, req);
    expect(repo.audits).toContainEqual(expect.objectContaining({ action: 'run_refused', outcome: 'refused', reasonCode: 'org_not_opted_in' }));
  });
});

describe('LiveGuardService.authorize: private / metadata targets and DNS rebinding', () => {
  it.each([
    ['cloud metadata', '169.254.169.254'],
    ['loopback', '127.0.0.1'],
    ['RFC1918', '10.1.2.3'],
    ['IPv6 ULA', 'fd00::5'],
  ])('refuses a verified-looking target that resolves to %s', async (_n, address) => {
    const { guard, repo } = setup([[{ address, family: address.includes(':') ? 6 : 4 }]]);
    const r = await guard.authorize(ORG, req);
    expect(reason(r)).toBe('target_address_forbidden');
    expect(repo.leases).toHaveLength(0); // no lease, so the worker has nothing to connect with
  });

  it('refuses a target whose stored host is internal-looking even if the row says verified', async () => {
    const { guard, repo } = setup();
    repo.targets.set(TARGET_ID, makeTarget({ host: 'admin.internal' }));
    expect(reason(await guard.authorize(ORG, req))).toBe('target_name_forbidden');
  });

  it('REBINDING: resolves exactly once and pins the first (public) answer; a later private answer is never consulted', async () => {
    // First lookup: public. Any second lookup would return the metadata IP (the attacker flips the record).
    const { guard, dns } = setup([[{ address: PUBLIC_IP, family: 4 }], [{ address: '169.254.169.254', family: 4 }]]);
    const r = await guard.authorize(ORG, req);
    expect(r.decision).toBe('allow');
    if (r.decision === 'allow') expect(r.pinnedIp).toBe(PUBLIC_IP);
    expect(dns.calls).toBe(1);
  });

  it('REBINDING (mixed records): one private answer among public ones refuses the target', async () => {
    const { guard } = setup([[{ address: PUBLIC_IP, family: 4 }, { address: '192.168.0.9', family: 4 }]]);
    expect(reason(await guard.authorize(ORG, req))).toBe('target_address_forbidden');
  });
});

describe('LiveGuardService.authorize: caps and abuse controls', () => {
  it('refuses a request above the effective caps and accepts one at or below', async () => {
    const { guard } = setup();
    const over = await guard.authorize(ORG, { ...req, requested: { maxRps: LIVE_KIND_CAPS.lighthouse.maxRps + 1 } });
    expect(reason(over)).toBe('caps_exceeded');
    const ok = await guard.authorize(ORG, { ...req, requested: { maxRps: 1 } });
    expect(ok.decision).toBe('allow');
    if (ok.decision === 'allow') expect(ok.caps.maxRps).toBe(1);
  });

  it('applies the per-target override and the org override (lowest wins)', async () => {
    const { guard, repo } = setup();
    repo.settings!.capsOverride = { maxRps: 2 };
    repo.targets.set(TARGET_ID, makeTarget({ capsOverride: { maxRps: 1 } }));
    const r = await guard.authorize(ORG, req);
    if (r.decision === 'allow') expect(r.caps.maxRps).toBe(1);
    expect(reason(await guard.authorize(ORG, { ...req, requested: { maxRps: 2 } }))).toBe('caps_exceeded');
  });

  it('enforces the per-target concurrency limit', async () => {
    const { guard } = setup();
    expect((await guard.authorize(ORG, req)).decision).toBe('allow');
    // The first lease is still active, so a second run on the same target is refused (concurrency before cooldown).
    expect(reason(await guard.authorize(ORG, req))).toBe('concurrency_limit');
  });

  it('enforces the cooldown between runs on one target', async () => {
    const { guard, repo } = setup();
    repo.lastAuthorized = repo.clock.now(); // a run was authorised just now and has already ended
    repo.clock.advance(LIVE_ABUSE_LIMITS.cooldownSecondsPerTarget - 1);
    expect(reason(await guard.authorize(ORG, req))).toBe('cooldown_active');
    repo.clock.advance(2);
    expect((await guard.authorize(ORG, req)).decision).toBe('allow');
  });

  it('enforces the daily frequency limits', async () => {
    const { guard, repo } = setup();
    repo.runsLastDay = LIVE_ABUSE_LIMITS.maxRunsPerTargetPerDay;
    expect(reason(await guard.authorize(ORG, req))).toBe('frequency_limit');
  });
});

describe('KILL SWITCH stops queued and running jobs', () => {
  it('a job QUEUED before the switch flips is refused when it starts (authorize runs at job start)', async () => {
    const { guard, kill } = setup();
    // job is sitting in the queue ... operator hits the global kill switch ...
    await kill.setGlobalKill('operator', true, 'incident drill');
    expect(reason(await guard.authorize(ORG, req))).toBe('global_kill_switch');
  });

  it('org kill refuses new runs of that org only', async () => {
    const { guard, kill } = setup();
    await kill.setOrgKill(ORG, '22222222-2222-4222-8222-222222222222', true, 'stop');
    expect(reason(await guard.authorize(ORG, req))).toBe('org_kill_switch');
  });

  it('a RUNNING job gets stop:true on its next heartbeat, and its lease ends as killed', async () => {
    const { guard, repo, kill } = setup();
    const a = await guard.authorize(ORG, req);
    if (a.decision !== 'allow') throw new Error('expected allow');
    expect(await guard.heartbeat(ORG, { leaseId: a.leaseId, requestsMade: 3, phase: 'running' })).toEqual({ stop: false });

    await kill.setOrgKill(ORG, '22222222-2222-4222-8222-222222222222', true, 'stop');
    const lease = repo.leases[0]!;
    expect(lease.status).toBe('killed'); // flipped in the same call as the switch (live_kill_leases)
    expect(lease.stopReason).toBe('kill_switch_org');
    expect(await guard.heartbeat(ORG, { leaseId: a.leaseId, requestsMade: 4, phase: 'running' })).toEqual({
      stop: true,
      reason: 'kill_switch_org',
    });
  });

  it('even if the lease row were still running, the heartbeat itself re-checks the switches and ends it', async () => {
    const { guard, repo } = setup();
    const a = await guard.authorize(ORG, req);
    if (a.decision !== 'allow') throw new Error('expected allow');
    repo.globalKill = true; // flipped without the bulk kill having run yet
    const hb = await guard.heartbeat(ORG, { leaseId: a.leaseId, requestsMade: 0, phase: 'running' });
    expect(hb).toEqual({ stop: true, reason: 'kill_switch_global' });
    expect(repo.leases[0]!.status).toBe('killed');
  });

  it('the global switch kills leases of every org', async () => {
    const { guard, repo, kill } = setup();
    await guard.authorize(ORG, req);
    repo.leases.push({ ...repo.leases[0]!, id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', orgId: OTHER_ORG });
    const { killedLeases } = await kill.setGlobalKill('operator', true, 'incident drill');
    expect(killedLeases).toBe(2);
    expect(repo.leases.every((l) => l.status === 'killed' && l.stopReason === 'kill_switch_global')).toBe(true);
  });

  it('the env lever LIVE_SCAN_GLOBAL_KILL stops everything with no database row at all', async () => {
    const { guard } = setup();
    process.env.LIVE_SCAN_GLOBAL_KILL = 'true';
    expect(reason(await guard.authorize(ORG, req))).toBe('global_kill_switch');
  });
});

describe('heartbeat: other stop conditions fail closed', () => {
  async function running() {
    const s = setup();
    const a = await s.guard.authorize(ORG, req);
    if (a.decision !== 'allow') throw new Error('expected allow');
    return { ...s, leaseId: a.leaseId };
  }

  it('stops when the target is revoked mid-run', async () => {
    const { guard, repo, leaseId } = await running();
    repo.targets.get(TARGET_ID)!.status = 'revoked';
    expect(await guard.heartbeat(ORG, { leaseId, requestsMade: 0, phase: 'running' })).toEqual({ stop: true, reason: 'target_revoked' });
  });

  it('stops when the org withdraws its opt-in', async () => {
    const { guard, repo, leaseId } = await running();
    repo.settings!.liveOptIn = false;
    expect(await guard.heartbeat(ORG, { leaseId, requestsMade: 0, phase: 'running' })).toEqual({ stop: true, reason: 'opt_in_withdrawn' });
  });

  it('stops when the reported request count passes the lease cap', async () => {
    const { guard, repo, leaseId } = await running();
    const cap = repo.leases[0]!.caps.maxTotalRequests;
    expect(await guard.heartbeat(ORG, { leaseId, requestsMade: cap + 1, phase: 'running' })).toEqual({ stop: true, reason: 'cap_exceeded' });
  });

  it('stops past the hard duration limit, and when a heartbeat arrives far too late', async () => {
    const a = await running();
    a.repo.clock.advance(60); // first heartbeat ok
    expect((await a.guard.heartbeat(ORG, { leaseId: a.leaseId, requestsMade: 0, phase: 'running' })).stop).toBe(false);
    a.repo.clock.advance(60); // 60s silence > 3 x 5s
    expect(await a.guard.heartbeat(ORG, { leaseId: a.leaseId, requestsMade: 0, phase: 'running' })).toEqual({ stop: true, reason: 'heartbeat_lost' });

    const b = await running();
    b.repo.clock.advance(100_000);
    expect(await b.guard.heartbeat(ORG, { leaseId: b.leaseId, requestsMade: 0, phase: 'running' })).toEqual({ stop: true, reason: 'duration_exceeded' });
  });

  it('answers stop:true for an unknown lease and for another org\'s lease', async () => {
    const { guard, leaseId } = await running();
    expect((await guard.heartbeat(ORG, { leaseId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', requestsMade: 0, phase: 'running' })).stop).toBe(true);
    expect((await guard.heartbeat(OTHER_ORG, { leaseId, requestsMade: 0, phase: 'running' })).stop).toBe(true);
  });

  it('finish is idempotent and cannot revive a killed lease', async () => {
    const { guard, repo, kill, leaseId } = await running();
    await kill.setOrgKill(ORG, '22222222-2222-4222-8222-222222222222', true, 'stop');
    await guard.finish(ORG, { leaseId, requestsMade: 5, outcome: 'completed' });
    expect(repo.leases[0]!.status).toBe('killed');
  });
});
