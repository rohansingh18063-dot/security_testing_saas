import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditInsert, LiveTargetsRepo } from './live-targets.repo';
import type { LiveAuditEntryDto } from '@audit/shared';

/** Worker actions have no user; RLS only needs a UUID-shaped user id (same convention as the GitHub module). */
export const LIVE_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Append-only trail of every live action: who, when, which target, allowed or refused, and a FIXED reason code.
 * Never stores remote content, tokens or user-typed text. record() is for events that are NOT part of a larger
 * transaction (refusals especially: a refusal must be logged even though the business transaction rolled back).
 */
@Injectable()
export class LiveAuditService {
  private readonly logger = new Logger(LiveAuditService.name);

  constructor(
    private readonly db: DbService,
    private readonly repo: LiveTargetsRepo,
  ) {}

  /** Best effort for refusals: failing to write an audit row must not turn a refusal into an approval. */
  async record(orgId: string, userId: string | null, entry: Omit<AuditInsert, 'orgId'>): Promise<void> {
    try {
      await this.db.withTenant({ orgId, userId: userId ?? LIVE_SYSTEM_USER_ID }, (c) =>
        this.repo.insertAudit(c, { ...entry, orgId, actorUserId: entry.actorUserId ?? userId }),
      );
    } catch (err) {
      // Log the code only; the entry might contain a host name and we keep logs value-free.
      this.logger.error(`live audit write failed (${entry.action}): ${(err as Error).name}`);
    }
  }

  async list(orgId: string, userId: string, limit = 100): Promise<LiveAuditEntryDto[]> {
    const rows = await this.db.withTenant({ orgId, userId }, (c) => this.repo.listAudit(c, orgId, limit));
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      outcome: r.outcome,
      reasonCode: r.reason_code,
      host: r.host,
      actorType: r.actor_type,
      actorUserId: r.actor_user_id,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
}
