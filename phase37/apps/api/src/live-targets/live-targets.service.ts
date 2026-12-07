import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  G5_ACK_TEXT,
  G5_ACK_VERSION,
  LIVE_REFUSAL_COPY,
} from '@audit/shared';
import type {
  LiveCaps,
  LiveChallengeDto,
  LiveSettingsDto,
  LiveTargetDto,
  OwnershipMethod,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { effectiveCeiling, sanitizeCaps } from './caps';
import { KillSwitchService } from './kill-switch.service';
import { LiveAuditService } from './live-audit.service';
import { effectiveTargetStatus, G5_ACK_TEXT_SHA256 } from './live-guard.service';
import { DNS_PORT, isLiveScanEnabled } from './live-targets.config';
import { LiveTargetsRepo, TargetRow } from './live-targets.repo';
import { challengeFor, newChallengeToken, OwnershipService, VerifyResult } from './ownership.service';
import { DnsPort, LiveRefusal, normalizeTargetUrl, resolveAndPin } from './target-validator';

/** Session-side management of targets, settings and the kill switch. Scans never start here; see LiveGuardService. */
@Injectable()
export class LiveTargetsService {
  constructor(
    private readonly db: DbService,
    private readonly repo: LiveTargetsRepo,
    private readonly kill: KillSwitchService,
    private readonly audit: LiveAuditService,
    private readonly ownership: OwnershipService,
    @Inject(DNS_PORT) private readonly dns: DnsPort,
  ) {}

  private static requireOwner(user: AuthUser): void {
    if (user.role !== 'owner') throw new ForbiddenException('Only an owner can do this');
  }

  private toDto(t: TargetRow, orgCaps: unknown): LiveTargetDto {
    const status = effectiveTargetStatus(t, new Date());
    // Report the caps a LOAD run could use; lighter run kinds are lower still.
    const caps: LiveCaps = effectiveCeiling('load', orgCaps, t.capsOverride);
    return {
      id: t.id,
      projectId: t.projectId,
      scheme: t.scheme,
      host: t.host,
      port: t.port,
      status,
      verifiedMethod: t.verifiedMethod,
      verifiedAt: t.verifiedAt?.toISOString() ?? null,
      verificationExpiresAt: t.verificationExpiresAt?.toISOString() ?? null,
      lastAttemptAt: t.lastAttemptAt?.toISOString() ?? null,
      blockedReason: t.blockedReason,
      caps,
      createdAt: t.createdAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------- settings
  async getSettings(user: AuthUser): Promise<LiveSettingsDto> {
    const ctx = { orgId: user.orgId, userId: user.userId };
    const globalKill = await this.kill.isGlobalKillActive();
    return this.db.withTenant(ctx, async (c) => {
      const s = await this.repo.getSettings(c, user.orgId);
      return {
        featureEnabled: isLiveScanEnabled(),
        optedIn: s?.liveOptIn ?? false,
        gateAcknowledged: await this.repo.hasAck(c, user.orgId, G5_ACK_VERSION, G5_ACK_TEXT_SHA256),
        ackVersion: G5_ACK_VERSION,
        ackText: G5_ACK_TEXT,
        orgKillActive: s?.killActive ?? false,
        globalKillActive: globalKill,
      };
    });
  }

  /** Owner only. Enabling needs the explicit confirmation of the CURRENT text; the acknowledgement row is append-only. */
  async setOptIn(user: AuthUser, enabled: boolean, ackVersion?: string, ackConfirmed?: boolean): Promise<void> {
    LiveTargetsService.requireOwner(user);
    if (enabled && (ackConfirmed !== true || ackVersion !== G5_ACK_VERSION)) {
      throw new BadRequestException('Please read and confirm the current live-scanning terms.');
    }
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      await this.repo.ensureSettings(c, user.orgId);
      if (enabled && !(await this.repo.hasAck(c, user.orgId, G5_ACK_VERSION, G5_ACK_TEXT_SHA256))) {
        await this.repo.insertAck(c, user.orgId, G5_ACK_VERSION, G5_ACK_TEXT_SHA256, user.userId);
        await this.repo.insertAudit(c, {
          orgId: user.orgId,
          actorType: 'user',
          actorUserId: user.userId,
          action: 'g5_acknowledged',
          outcome: 'info',
          metadata: { ackVersion: G5_ACK_VERSION },
        });
      }
      await this.repo.setOptIn(c, user.orgId, enabled, user.userId);
      await this.repo.insertAudit(c, {
        orgId: user.orgId,
        actorType: 'user',
        actorUserId: user.userId,
        action: enabled ? 'opt_in_enabled' : 'opt_in_disabled',
        outcome: 'info',
      });
    });
  }

  /** Any member may switch the org kill switch ON (stopping is always safe); only an owner may switch it OFF. */
  async setOrgKill(user: AuthUser, active: boolean, reason?: string): Promise<{ killedLeases: number }> {
    if (!active) LiveTargetsService.requireOwner(user);
    return this.kill.setOrgKill(user.orgId, user.userId, active, reason?.trim() || null);
  }

  // ----------------------------------------------------------------- targets
  async list(user: AuthUser): Promise<LiveTargetDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const s = await this.repo.getSettings(c, user.orgId);
      return (await this.repo.listTargets(c, user.orgId)).map((t) => this.toDto(t, s?.capsOverride));
    });
  }

  /** Owner only. Rejects internal names/addresses immediately, so a bad target never even sits in the list. */
  async create(user: AuthUser, baseUrl: string, projectId?: string): Promise<{ target: LiveTargetDto; challenge: LiveChallengeDto }> {
    LiveTargetsService.requireOwner(user);
    let n;
    try {
      n = normalizeTargetUrl(baseUrl);
      await resolveAndPin(n.host, this.dns); // every answer must be public
    } catch (err) {
      if (err instanceof LiveRefusal) {
        await this.audit.record(user.orgId, user.userId, {
          actorType: 'user',
          action: 'target_created',
          outcome: 'refused',
          reasonCode: err.reason,
          metadata: { category: err.category ?? null }, // never the typed text
        });
        throw new BadRequestException(LIVE_REFUSAL_COPY[err.reason]);
      }
      throw err;
    }
    try {
      return await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
        const row = await this.repo.insertTarget(c, {
          orgId: user.orgId,
          projectId: projectId ?? null,
          scheme: n.scheme,
          host: n.host,
          port: n.port,
          token: newChallengeToken(),
          userId: user.userId,
        });
        await this.repo.insertAudit(c, {
          orgId: user.orgId,
          actorType: 'user',
          actorUserId: user.userId,
          action: 'target_created',
          targetId: row.id,
          host: row.host,
          outcome: 'allowed',
        });
        return { target: this.toDto(row, undefined), challenge: challengeFor(row) };
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException('This site is already on your list.');
      if ((err as { code?: string }).code === '23503') throw new BadRequestException('Unknown project.');
      throw err;
    }
  }

  async challenge(user: AuthUser, id: string): Promise<LiveChallengeDto> {
    const t = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (c) => this.repo.getTarget(c, user.orgId, id));
    if (!t || t.status === 'revoked') throw new NotFoundException('Site not found');
    return challengeFor(t);
  }

  async verify(user: AuthUser, id: string, method: OwnershipMethod): Promise<VerifyResult> {
    LiveTargetsService.requireOwner(user);
    const r = await this.ownership.verify(user.orgId, user.userId, id, method);
    if (!r) throw new NotFoundException('Site not found');
    return r;
  }

  async revoke(user: AuthUser, id: string): Promise<void> {
    LiveTargetsService.requireOwner(user);
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const t = await this.repo.getTarget(c, user.orgId, id, true);
      if (!t) throw new NotFoundException('Site not found');
      await this.repo.setTargetStatus(c, user.orgId, id, 'revoked', null);
      await this.repo.insertAudit(c, {
        orgId: user.orgId,
        actorType: 'user',
        actorUserId: user.userId,
        action: 'target_revoked',
        targetId: id,
        host: t.host,
        outcome: 'info',
      });
    });
    // Running leases for a revoked target stop at their next heartbeat (stopReasonFor: target_revoked).
  }

  /** Owner only. Values are lowered to the platform hard caps by the schema; effectiveCeiling() enforces it again. */
  async setTargetCaps(user: AuthUser, id: string, caps: Partial<LiveCaps>): Promise<void> {
    LiveTargetsService.requireOwner(user);
    const clean = sanitizeCaps(caps);
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const t = await this.repo.getTarget(c, user.orgId, id, true);
      if (!t || t.status === 'revoked') throw new NotFoundException('Site not found');
      await this.repo.setTargetCaps(c, user.orgId, id, clean);
      await this.repo.insertAudit(c, {
        orgId: user.orgId,
        actorType: 'user',
        actorUserId: user.userId,
        action: 'caps_changed',
        targetId: id,
        host: t.host,
        outcome: 'info',
        metadata: { caps: clean },
      });
    });
  }
}
