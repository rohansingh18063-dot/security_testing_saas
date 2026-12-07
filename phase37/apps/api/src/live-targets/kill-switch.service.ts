import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { LiveRefusalReason, LiveStopReason } from '@audit/shared';
import { DbService } from '../db/db.service';
import { LIVE_SYSTEM_USER_ID } from './live-audit.service';
import { isEnvKillActive, isLiveScanEnabled } from './live-targets.config';
import { LiveTargetsRepo } from './live-targets.repo';

/**
 * Kill switch, two levels, both DURABLE (database rows, so a restart cannot un-kill) plus an env emergency lever:
 *  - GLOBAL (platform operator): live_global_kill + LIVE_SCAN_GLOBAL_KILL env. Stops every org.
 *  - ORG (any member can turn ON, only an owner can turn OFF): live_org_settings.kill_active.
 *
 * "Instant stop" is implemented in three places so there is no window where a queued or running job continues:
 *  1. turning a switch ON runs live_kill_leases() in the SAME request: every authorized/running lease becomes
 *     'killed' (final; a trigger forbids resurrecting it);
 *  2. LiveGuardService.authorize() checks the switches again inside the lease transaction, so a job that was
 *     QUEUED before the flip is refused when it starts, and a race with the flip cannot create a new lease;
 *  3. heartbeats re-check the switches; the worker stops within one heartbeat (LIVE_HEARTBEAT_SECONDS) and also
 *     stops if heartbeats fail (fail closed).
 */
@Injectable()
export class KillSwitchService {
  constructor(
    private readonly db: DbService,
    private readonly repo: LiveTargetsRepo,
  ) {}

  /** Refusal reason if any switch (or the feature flag) blocks live actions, else null. Runs on the caller's tx. */
  async blockingReason(c: PoolClient, orgId: string): Promise<LiveRefusalReason | null> {
    if (!isLiveScanEnabled()) return 'feature_disabled';
    if (isEnvKillActive() || (await this.repo.getGlobalKill(c))) return 'global_kill_switch';
    const s = await this.repo.getSettings(c, orgId);
    if (s?.killActive) return 'org_kill_switch';
    return null;
  }

  /** Same decision expressed as a stop reason, for heartbeats of a lease that is already running. */
  async stopReason(c: PoolClient, orgId: string): Promise<LiveStopReason | null> {
    if (!isLiveScanEnabled()) return 'flag_disabled';
    if (isEnvKillActive() || (await this.repo.getGlobalKill(c))) return 'kill_switch_global';
    const s = await this.repo.getSettings(c, orgId);
    if (s?.killActive) return 'kill_switch_org';
    return null;
  }

  /** Org switch. Turning ON is allowed for every member and stops this org's leases immediately. */
  async setOrgKill(orgId: string, userId: string, active: boolean, reason: string | null): Promise<{ killedLeases: number }> {
    return this.db.withTenant({ orgId, userId }, async (c) => {
      await this.repo.ensureSettings(c, orgId);
      await this.repo.setOrgKill(c, orgId, active, reason, userId);
      const killed = active ? await this.repo.killLeases(c, orgId, 'kill_switch_org') : 0;
      await this.repo.insertAudit(c, {
        orgId,
        actorType: 'user',
        actorUserId: userId,
        action: active ? 'kill_switch_on' : 'kill_switch_off',
        outcome: 'info',
        metadata: { scope: 'org', killedLeases: killed },
      });
      return { killedLeases: killed };
    });
  }

  /**
   * GLOBAL switch, called only from the operator controller (never from a tenant route). Turning it ON kills
   * every non-terminal lease of EVERY org in one statement.
   */
  async setGlobalKill(actor: string, active: boolean, reason: string): Promise<{ killedLeases: number }> {
    return this.db.withoutTenant(async (c) => {
      await this.repo.setGlobalKill(c, active, reason, actor);
      return { killedLeases: active ? await this.repo.killLeases(c, null, 'kill_switch_global') : 0 };
    });
  }

  async isGlobalKillActive(): Promise<boolean> {
    if (isEnvKillActive()) return true;
    return this.db.withTenant({ orgId: LIVE_SYSTEM_ORG_PLACEHOLDER, userId: LIVE_SYSTEM_USER_ID }, (c) =>
      this.repo.getGlobalKill(c),
    );
  }
}

// The global row is readable by any session; withTenant only needs UUID-shaped values.
const LIVE_SYSTEM_ORG_PLACEHOLDER = '00000000-0000-0000-0000-000000000000';
