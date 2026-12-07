import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  G5_ACK_TEXT,
  G5_ACK_VERSION,
  LIVE_ABUSE_LIMITS,
  LIVE_HEARTBEAT_MISS_LIMIT,
  LIVE_HEARTBEAT_SECONDS,
  LIVE_LEASE_GRACE_SECONDS,
} from '@audit/shared';
import type {
  LiveAuthorizeRequest,
  LiveAuthorizeResponse,
  LiveFinishRequest,
  LiveHeartbeatRequest,
  LiveHeartbeatResponse,
  LiveStopReason,
  LiveTargetStatus,
} from '@audit/shared';
import { DbService } from '../db/db.service';
import { clipTotalToPace, effectiveCeiling, resolveCaps } from './caps';
import { KillSwitchService } from './kill-switch.service';
import { LIVE_SYSTEM_USER_ID, LiveAuditService } from './live-audit.service';
import { Clock, DNS_PORT, LIVE_CLOCK } from './live-targets.config';
import { LiveTargetsRepo, TargetRow } from './live-targets.repo';
import { DnsPort, LiveRefusal, resolveAndPin } from './target-validator';
import { forbiddenHostnameCategory } from './ip-policy';

export const G5_ACK_TEXT_SHA256 = createHash('sha256').update(G5_ACK_TEXT).digest('hex');

/** Verified-but-past-its-TTL is reported as 'expired' at READ time, whatever the stored status says. */
export function effectiveTargetStatus(t: Pick<TargetRow, 'status' | 'verificationExpiresAt'>, now: Date): LiveTargetStatus {
  if (t.status === 'verified' && (!t.verificationExpiresAt || t.verificationExpiresAt.getTime() <= now.getTime())) {
    return 'expired';
  }
  return t.status;
}

const HEARTBEAT_DEADLINE_SECONDS = LIVE_HEARTBEAT_SECONDS * LIVE_HEARTBEAT_MISS_LIMIT;

/**
 * THE guard. No live traffic (page load, load test, ZAP) may be generated without a lease from authorize().
 * authorize() allows a run only if ALL of these hold, checked in this order (the first failure is the reason):
 *   1. FEATURE_LIVE_SCAN_ENABLED === 'true'                    -> feature_disabled
 *   2. no global kill (env or database)                         -> global_kill_switch
 *   3. no org kill switch                                       -> org_kill_switch
 *   4. org opted in (an owner switched live scanning on)        -> org_not_opted_in
 *   5. a recorded G5 acknowledgement for the CURRENT text+version-> g5_not_acknowledged
 *   6. target exists, belongs to this org (RLS + explicit org_id) -> target_not_found
 *   7. target verified and inside its re-verify TTL             -> target_not_verified / verification_expired
 *   8. run kind allowed for the verification method             -> run_kind_not_allowed
 *   9. host name and EVERY resolved address public (rebinding)  -> target_name_forbidden / target_address_forbidden
 *  10. requested load within the effective caps                 -> caps_exceeded
 *  11. concurrency, cooldown and daily-frequency limits         -> concurrency_limit / cooldown_active / frequency_limit
 * Steps 1-8 and 10-11 run AGAIN inside the lease transaction under a per-org advisory lock, so a kill switch flipped,
 * a target revoked or a parallel request racing this one cannot slip past a stale first check.
 * Every decision (allow and refuse) is written to live_audit with a fixed reason code.
 * The org id always comes from the verified worker token (internal API) or the session; never from a request body.
 */
@Injectable()
export class LiveGuardService {
  private readonly now: Clock;

  constructor(
    private readonly db: DbService,
    private readonly repo: LiveTargetsRepo,
    private readonly kill: KillSwitchService,
    private readonly audit: LiveAuditService,
    @Inject(DNS_PORT) private readonly dns: DnsPort,
    @Optional() @Inject(LIVE_CLOCK) clock?: Clock,
  ) {
    this.now = clock ?? (() => new Date());
  }

  async authorize(orgId: string, req: LiveAuthorizeRequest): Promise<LiveAuthorizeResponse> {
    const ctx = { orgId, userId: LIVE_SYSTEM_USER_ID };
    let hostForAudit: string | null = null;
    try {
      // Pass 1: cheap state checks without holding a lock, so DNS (slow, remote) never runs inside a transaction.
      const t1 = await this.db.withTenant(ctx, (c) => this.preflight(c, orgId, req));
      hostForAudit = t1.host;
      const pinned = await resolveAndPin(t1.host, this.dns);

      // Pass 2: authoritative. Lock the org, re-check everything that can change, enforce caps/abuse, insert the lease.
      return await this.db.withTenant(ctx, async (c) => {
        await this.repo.lockOrg(c, orgId);
        const t = await this.preflight(c, orgId, req);
        const settings = await this.repo.getSettings(c, orgId);

        const ceiling = effectiveCeiling(req.runKind, settings?.capsOverride, t.capsOverride);
        const caps = clipTotalToPace(resolveCaps(ceiling, req.requested));

        await this.repo.expireStaleLeases(c, orgId, HEARTBEAT_DEADLINE_SECONDS);
        await this.enforceAbuseLimits(c, orgId, t.id);

        const lease = await this.repo.insertLease(c, {
          orgId,
          targetId: t.id,
          auditId: req.auditId ?? null,
          runKind: req.runKind,
          caps,
          pinnedIp: pinned.pinnedIp,
          ttlSeconds: caps.maxDurationSeconds + LIVE_LEASE_GRACE_SECONDS,
        });
        await this.repo.insertAudit(c, {
          orgId,
          actorType: 'worker',
          action: 'run_authorized',
          targetId: t.id,
          leaseId: lease.id,
          host: t.host,
          outcome: 'allowed',
          metadata: { runKind: req.runKind, caps },
        });
        return {
          decision: 'allow',
          leaseId: lease.id,
          pinnedIp: pinned.pinnedIp,
          scheme: t.scheme,
          host: t.host,
          port: t.port,
          caps,
          leaseExpiresAt: lease.leaseExpiresAt.toISOString(),
          heartbeatSeconds: LIVE_HEARTBEAT_SECONDS,
        } satisfies LiveAuthorizeResponse;
      });
    } catch (err) {
      if (!(err instanceof LiveRefusal)) throw err; // real faults surface as 500, never as an approval
      await this.audit.record(orgId, null, {
        actorType: 'worker',
        action: 'run_refused',
        targetId: req.targetId,
        host: hostForAudit,
        outcome: 'refused',
        reasonCode: err.reason,
        metadata: { runKind: req.runKind, category: err.category ?? null },
      });
      return { decision: 'refuse', reason: err.reason };
    }
  }

  /** Checks 1-8 (pure state). Throws LiveRefusal; returns the target on success. */
  private async preflight(c: PoolClient, orgId: string, req: LiveAuthorizeRequest): Promise<TargetRow> {
    const blocked = await this.kill.blockingReason(c, orgId);
    if (blocked) throw new LiveRefusal(blocked);

    const settings = await this.repo.getSettings(c, orgId);
    if (!settings?.liveOptIn) throw new LiveRefusal('org_not_opted_in');
    if (!(await this.repo.hasAck(c, orgId, G5_ACK_VERSION, G5_ACK_TEXT_SHA256))) throw new LiveRefusal('g5_not_acknowledged');

    const t = await this.repo.getTarget(c, orgId, req.targetId);
    if (!t) throw new LiveRefusal('target_not_found');
    const status = effectiveTargetStatus(t, this.now());
    if (status === 'expired') throw new LiveRefusal('verification_expired');
    if (status !== 'verified') throw new LiveRefusal('target_not_verified');

    // Rows can predate a policy tightening: re-run the name policy on every authorisation.
    const cat = forbiddenHostnameCategory(t.host);
    if (cat) throw new LiveRefusal('target_name_forbidden', cat);

    // Load generation and ZAP need proof of control of the WEB SERVER, not only of the DNS zone: a DNS TXT record
    // can be published by someone who administers a parent zone but not the host being hit.
    if (req.runKind !== 'lighthouse' && t.verifiedMethod !== 'well_known_file') {
      throw new LiveRefusal('run_kind_not_allowed', 'needs_file_verification');
    }
    return t;
  }

  private async enforceAbuseLimits(c: PoolClient, orgId: string, targetId: string): Promise<void> {
    if ((await this.repo.countActiveLeases(c, orgId)) >= LIVE_ABUSE_LIMITS.maxConcurrentRunsPerOrg) {
      throw new LiveRefusal('concurrency_limit', 'org');
    }
    if ((await this.repo.countActiveLeases(c, orgId, targetId)) >= LIVE_ABUSE_LIMITS.maxConcurrentRunsPerTarget) {
      throw new LiveRefusal('concurrency_limit', 'target');
    }
    const last = await this.repo.lastAuthorizedAt(c, orgId, targetId);
    if (last && this.now().getTime() - last.getTime() < LIVE_ABUSE_LIMITS.cooldownSecondsPerTarget * 1000) {
      throw new LiveRefusal('cooldown_active');
    }
    if ((await this.repo.countRunsLastDay(c, orgId, targetId)) >= LIVE_ABUSE_LIMITS.maxRunsPerTargetPerDay) {
      throw new LiveRefusal('frequency_limit', 'target');
    }
    if ((await this.repo.countRunsLastDay(c, orgId)) >= LIVE_ABUSE_LIMITS.maxRunsPerOrgPerDay) {
      throw new LiveRefusal('frequency_limit', 'org');
    }
  }

  /**
   * Worker heartbeat. The answer {stop:true} means: stop sending traffic now. It is returned when ANY of these is
   * true: lease already terminal (killed/expired/finished), feature flag off, global or org kill switch on, org
   * opt-in withdrawn, target revoked or its verification expired, lease past its hard stop, heartbeat arrived too
   * late, or the reported request count is above the lease cap. A lease that is stopped here is ended in the same
   * transaction, so the database row and the worker agree. Unknown lease ids also get stop:true.
   */
  async heartbeat(orgId: string, req: LiveHeartbeatRequest): Promise<LiveHeartbeatResponse> {
    return this.db.withTenant({ orgId, userId: LIVE_SYSTEM_USER_ID }, async (c) => {
      const lease = await this.repo.getLease(c, orgId, req.leaseId, true);
      if (!lease) return { stop: true };
      if (lease.status !== 'authorized' && lease.status !== 'running') {
        return { stop: true, reason: lease.stopReason ?? 'worker_error' };
      }
      const reason = await this.stopReasonFor(c, orgId, lease, req.requestsMade);
      if (reason) {
        const status = reason === 'duration_exceeded' || reason === 'heartbeat_lost' ? 'expired' : 'killed';
        await this.repo.endLease(c, orgId, lease.id, status, reason, req.requestsMade);
        await this.repo.insertAudit(c, {
          orgId,
          actorType: 'system',
          action: 'run_heartbeat_stop',
          targetId: lease.targetId,
          leaseId: lease.id,
          outcome: 'info',
          reasonCode: reason,
        });
        return { stop: true, reason };
      }
      await this.repo.heartbeatLease(c, orgId, lease.id, req.requestsMade);
      return { stop: false };
    });
  }

  private async stopReasonFor(
    c: PoolClient,
    orgId: string,
    lease: { targetId: string; caps: { maxTotalRequests: number }; leaseExpiresAt: Date; lastHeartbeatAt: Date | null },
    requestsMade: number,
  ): Promise<LiveStopReason | null> {
    const killed = await this.kill.stopReason(c, orgId);
    if (killed) return killed;
    const settings = await this.repo.getSettings(c, orgId);
    if (!settings?.liveOptIn) return 'opt_in_withdrawn';
    const now = this.now();
    if (lease.leaseExpiresAt.getTime() <= now.getTime()) return 'duration_exceeded';
    if (lease.lastHeartbeatAt && now.getTime() - lease.lastHeartbeatAt.getTime() > HEARTBEAT_DEADLINE_SECONDS * 1000) {
      return 'heartbeat_lost';
    }
    if (requestsMade > lease.caps.maxTotalRequests) return 'cap_exceeded';
    const t = await this.repo.getTarget(c, orgId, lease.targetId);
    if (!t || t.status === 'revoked' || t.status === 'blocked' || t.status === 'pending_verification') return 'target_revoked';
    if (effectiveTargetStatus(t, now) === 'expired') return 'verification_expired';
    return null;
  }

  /** Worker reports it has stopped. Idempotent: finishing a lease that is already terminal changes nothing. */
  async finish(orgId: string, req: LiveFinishRequest): Promise<void> {
    await this.db.withTenant({ orgId, userId: LIVE_SYSTEM_USER_ID }, async (c) => {
      const lease = await this.repo.getLease(c, orgId, req.leaseId, true);
      if (!lease || (lease.status !== 'authorized' && lease.status !== 'running')) return;
      const ok = req.outcome === 'completed';
      await this.repo.endLease(c, orgId, lease.id, ok ? 'finished' : 'failed', ok ? 'completed' : 'worker_error', req.requestsMade);
      await this.repo.insertAudit(c, {
        orgId,
        actorType: 'worker',
        action: 'run_finished',
        targetId: lease.targetId,
        leaseId: lease.id,
        outcome: 'info',
        reasonCode: ok ? 'completed' : 'worker_error',
        metadata: { requestsMade: req.requestsMade },
      });
    });
  }
}
