import { Injectable } from '@nestjs/common';
import { G5_ACK_VERSION } from '@audit/shared';
import type { PoolClient } from 'pg';
import { KillSwitchService } from '../live-targets/kill-switch.service';
import { G5_ACK_TEXT_SHA256, effectiveTargetStatus } from '../live-targets/live-guard.service';
import { LiveTargetsRepo } from '../live-targets/live-targets.repo';

/** Same words as the 5a lease kinds. */
export type LiveGuardAction = 'lighthouse' | 'load' | 'zap_baseline';

/**
 * Contract name from the brief: LiveTargetGuard.assertAllowed(targetId, action). 5a staged LiveGuardService
 * (authorize/heartbeat/finish) but no class of this name, and authorize() CREATES a lease, so it cannot be reused to
 * "check again". This abstract class is the contract the 5b ingest depends on; LiveTargetGuardImpl below implements
 * it from 5a's exported pieces (KillSwitchService, LiveTargetsRepo, effectiveTargetStatus). If 5a later ships its own
 * LiveTargetGuard, bind that instead (one provider line in live-results.module.ts) and delete this file.
 *
 * Deviation from the one-line contract: a third argument carries the org and the open tenant transaction. The org
 * is passed explicitly (it comes from the worker token), never read from ambient state, so a missing context cannot
 * silently widen access. Throws on ANY doubt; resolves only when the live action is allowed right now.
 */
export abstract class LiveTargetGuard {
  abstract assertAllowed(targetId: string, action: LiveGuardAction, ctx: { orgId: string; client: PoolClient }): Promise<void>;
}

/** Thrown on refusal; `code` is a fixed LiveRefusalReason-style code, never remote content. */
export class LiveGuardRefused extends Error {
  constructor(readonly code: string) {
    super(`live action refused: ${code}`);
    this.name = 'LiveGuardRefused';
  }
}

@Injectable()
export class LiveTargetGuardImpl extends LiveTargetGuard {
  constructor(
    private readonly kill: KillSwitchService,
    private readonly repo: LiveTargetsRepo,
  ) {
    super();
  }

  async assertAllowed(targetId: string, action: LiveGuardAction, ctx: { orgId: string; client: PoolClient }): Promise<void> {
    const { orgId, client: c } = ctx;
    // Flag, global kill (env + DB), org kill.
    const blocked = await this.kill.blockingReason(c, orgId);
    if (blocked) throw new LiveGuardRefused(blocked);
    // Opt-in and recorded acknowledgement of the CURRENT G5 text.
    const settings = await this.repo.getSettings(c, orgId);
    if (!settings?.liveOptIn) throw new LiveGuardRefused('org_not_opted_in');
    if (!(await this.repo.hasAck(c, orgId, G5_ACK_VERSION, G5_ACK_TEXT_SHA256))) throw new LiveGuardRefused('g5_not_acknowledged');
    // Target exists, is verified and the verification has not expired.
    const t = await this.repo.getTarget(c, orgId, targetId);
    if (!t) throw new LiveGuardRefused('target_not_found');
    const status = effectiveTargetStatus(t, new Date());
    if (status === 'expired') throw new LiveGuardRefused('verification_expired');
    if (status !== 'verified') throw new LiveGuardRefused('target_not_verified');
    // Same rule as 5a authorize(): load and ZAP need proof of control of the web server, not only of DNS.
    if (action !== 'lighthouse' && t.verifiedMethod !== 'well_known_file') throw new LiveGuardRefused('run_kind_not_allowed');
  }
}
