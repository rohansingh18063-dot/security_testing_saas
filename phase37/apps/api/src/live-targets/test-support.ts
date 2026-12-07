/**
 * Shared in-memory fakes for the live-targets specs (written, not run, in this build phase).
 * FakeRepo mimics just the LiveTargetsRepo behaviour the services rely on, including the DB rules that matter for
 * safety: terminal leases are final, killLeases flips every non-terminal lease, requests_made is monotonic.
 * No network, no database, no timers. All identifiers and hosts are obviously fake.
 */
import { G5_ACK_VERSION } from '@audit/shared';
import type { LiveCaps, LiveRunKind, LiveStopReason } from '@audit/shared';
import { G5_ACK_TEXT_SHA256 } from './live-guard.service';
import type { LeaseRow, SettingsRow, TargetRow } from './live-targets.repo';
import type { DnsPort, ResolvedAddress } from './target-validator';

export const ORG = '11111111-1111-4111-8111-111111111111';
export const OTHER_ORG = '99999999-9999-4999-8999-999999999999';
export const USER = '22222222-2222-4222-8222-222222222222';
export const TARGET_ID = '33333333-3333-4333-8333-333333333333';
export const PUBLIC_IP = '93.184.216.34'; // example.com's long-standing address, used only as a "public" sample
export const TOKEN43 = 'A'.repeat(43);

export class FakeClock {
  constructor(public t = new Date('2026-12-01T10:00:00Z')) {}
  now = (): Date => new Date(this.t.getTime());
  advance(seconds: number): void {
    this.t = new Date(this.t.getTime() + seconds * 1000);
  }
}

/** DNS fake: a script of answers per call so a test can model a rebinding attacker (public first, private after). */
export class FakeDns implements DnsPort {
  calls = 0;
  txt: string[] = [];
  constructor(public script: ResolvedAddress[][] = [[{ address: PUBLIC_IP, family: 4 }]]) {}
  async resolveAddresses(): Promise<ResolvedAddress[]> {
    const i = Math.min(this.calls, this.script.length - 1);
    this.calls++;
    return this.script[i]!;
  }
  async resolveTxt(): Promise<string[]> {
    return this.txt;
  }
}

export function makeTarget(over: Partial<TargetRow> = {}, clock = new FakeClock()): TargetRow {
  return {
    id: TARGET_ID,
    orgId: ORG,
    projectId: null,
    scheme: 'https',
    host: 'shop.example-customer.com',
    port: 443,
    status: 'verified',
    verificationToken: TOKEN43,
    verifiedMethod: 'well_known_file',
    verifiedAt: clock.now(),
    verificationExpiresAt: new Date(clock.t.getTime() + 30 * 86_400_000),
    lastAttemptAt: null,
    blockedReason: null,
    capsOverride: {},
    createdAt: clock.now(),
    ...over,
  };
}

export class FakeRepo {
  /** One clock shared with the service under test (pass repo.clock.now as LIVE_CLOCK). */
  clock = new FakeClock();
  settings: SettingsRow | null = { orgId: ORG, liveOptIn: true, killActive: false, killReason: null, capsOverride: {} };
  acks = new Set<string>([`${G5_ACK_VERSION}:${G5_ACK_TEXT_SHA256}`]);
  globalKill = false;
  targets = new Map<string, TargetRow>();
  leases: LeaseRow[] = [];
  audits: { action: string; outcome: string; reasonCode?: string | null }[] = [];
  attempts: { outcome: string }[] = [];
  lastAuthorized: Date | null = null;
  runsLastDay = 0;
  private seq = 0;

  async getSettings(): Promise<SettingsRow | null> {
    return this.settings;
  }
  async ensureSettings(): Promise<void> {
    this.settings ??= { orgId: ORG, liveOptIn: false, killActive: false, killReason: null, capsOverride: {} };
  }
  async setOrgKill(_c: unknown, _o: string, active: boolean): Promise<void> {
    this.settings!.killActive = active;
  }
  async hasAck(_c: unknown, _o: string, v: string, h: string): Promise<boolean> {
    return this.acks.has(`${v}:${h}`);
  }
  async insertAck(_c: unknown, _o: string, v: string, h: string): Promise<void> {
    this.acks.add(`${v}:${h}`);
  }
  async setOptIn(_c: unknown, _o: string, enabled: boolean): Promise<void> {
    this.settings!.liveOptIn = enabled;
  }
  async insertTarget(_c: unknown, t: { host: string; scheme: 'https' | 'http'; port: number; token: string }): Promise<TargetRow> {
    const row = makeTarget({
      id: `dddddddd-dddd-4ddd-8ddd-${String(++this.seq).padStart(12, '0')}`,
      host: t.host,
      scheme: t.scheme,
      port: t.port,
      verificationToken: t.token,
      status: 'pending_verification',
      verifiedMethod: null,
      verifiedAt: null,
      verificationExpiresAt: null,
    });
    this.targets.set(row.id, row);
    return row;
  }
  async setTargetStatus(_c: unknown, _o: string, id: string, status: TargetRow['status']): Promise<void> {
    this.targets.get(id)!.status = status;
  }
  async getGlobalKill(): Promise<boolean> {
    return this.globalKill;
  }
  async setGlobalKill(_c: unknown, active: boolean): Promise<void> {
    this.globalKill = active;
  }
  async killLeases(_c: unknown, orgId: string | null, reason: 'kill_switch_global' | 'kill_switch_org'): Promise<number> {
    let n = 0;
    for (const l of this.leases) {
      if ((l.status === 'authorized' || l.status === 'running') && (orgId === null || l.orgId === orgId)) {
        l.status = 'killed';
        l.stopReason = reason;
        n++;
      }
    }
    return n;
  }
  async getTarget(_c: unknown, orgId: string, id: string): Promise<TargetRow | null> {
    const t = this.targets.get(id);
    return t && t.orgId === orgId ? t : null; // models RLS + explicit org_id
  }
  async lockOrg(): Promise<void> {}
  async expireStaleLeases(): Promise<number> {
    return 0;
  }
  async countActiveLeases(_c: unknown, orgId: string, targetId?: string): Promise<number> {
    return this.leases.filter(
      (l) => l.orgId === orgId && (l.status === 'authorized' || l.status === 'running') && (!targetId || l.targetId === targetId),
    ).length;
  }
  async lastAuthorizedAt(): Promise<Date | null> {
    return this.lastAuthorized;
  }
  async countRunsLastDay(): Promise<number> {
    return this.runsLastDay;
  }
  async insertLease(
    _c: unknown,
    l: { orgId: string; targetId: string; runKind: LiveRunKind; caps: LiveCaps; pinnedIp: string; ttlSeconds: number },
  ): Promise<LeaseRow> {
    const row: LeaseRow = {
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(++this.seq).padStart(12, '0')}`,
      orgId: l.orgId,
      targetId: l.targetId,
      runKind: l.runKind,
      status: 'authorized',
      caps: l.caps,
      pinnedIp: l.pinnedIp,
      requestsMade: 0,
      stopReason: null,
      authorizedAt: this.clock.now(),
      startedAt: null,
      lastHeartbeatAt: null,
      leaseExpiresAt: new Date(this.clock.t.getTime() + l.ttlSeconds * 1000),
    };
    this.leases.push(row);
    this.lastAuthorized = this.clock.now();
    return row;
  }
  async getLease(_c: unknown, orgId: string, id: string): Promise<LeaseRow | null> {
    return this.leases.find((l) => l.id === id && l.orgId === orgId) ?? null;
  }
  async heartbeatLease(_c: unknown, _o: string, id: string, requestsMade: number): Promise<void> {
    const l = this.leases.find((x) => x.id === id)!;
    l.status = 'running';
    l.lastHeartbeatAt = this.clock.now();
    l.requestsMade = Math.max(l.requestsMade, requestsMade);
  }
  async endLease(
    _c: unknown,
    _o: string,
    id: string,
    status: LeaseRow['status'],
    reason: LiveStopReason,
    requestsMade: number,
  ): Promise<void> {
    const l = this.leases.find((x) => x.id === id)!;
    if (l.status === 'authorized' || l.status === 'running') {
      l.status = status;
      l.stopReason = reason;
      l.requestsMade = Math.max(l.requestsMade, requestsMade);
    }
  }
  async insertAudit(_c: unknown, a: { action: string; outcome: string; reasonCode?: string | null }): Promise<void> {
    this.audits.push({ action: a.action, outcome: a.outcome, reasonCode: a.reasonCode });
  }
  async insertAttempt(_c: unknown, a: { outcome: string }): Promise<void> {
    this.attempts.push({ outcome: a.outcome });
  }
  async countAttemptsLastHour(): Promise<number> {
    return this.attempts.length;
  }
  async markVerified(_c: unknown, _o: string, id: string): Promise<void> {
    const t = this.targets.get(id)!;
    t.status = 'verified';
  }
  async touchAttempt(): Promise<void> {}
}

/** DbService fake: runs fn at once with a dummy client (the FakeRepo ignores it). */
export const fakeDb = () => ({
  withTenant: async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({}),
  withoutTenant: async (fn: (c: unknown) => Promise<unknown>) => fn({}),
});

/** Enables the platform flag for a test and restores the previous env afterwards (call in beforeEach/afterEach). */
export function withLiveEnv(): { enable(): void; restore(): void } {
  const saved = { flag: process.env.FEATURE_LIVE_SCAN_ENABLED, kill: process.env.LIVE_SCAN_GLOBAL_KILL };
  return {
    enable() {
      process.env.FEATURE_LIVE_SCAN_ENABLED = 'true';
      delete process.env.LIVE_SCAN_GLOBAL_KILL;
    },
    restore() {
      if (saved.flag === undefined) delete process.env.FEATURE_LIVE_SCAN_ENABLED;
      else process.env.FEATURE_LIVE_SCAN_ENABLED = saved.flag;
      if (saved.kill === undefined) delete process.env.LIVE_SCAN_GLOBAL_KILL;
      else process.env.LIVE_SCAN_GLOBAL_KILL = saved.kill;
    },
  };
}
