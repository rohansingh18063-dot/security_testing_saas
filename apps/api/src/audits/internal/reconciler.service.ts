import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AUDIT_DEFAULTS } from '@audit/shared';
import { DbService } from '../../db/db.service';
import { AuditInternalService } from './audit-internal.service';

export const RECONCILE_INTERVAL_MS = 30_000;

interface StaleRow {
  org_id: string;
  audit_id: string;
  module_id: string;
}
interface OverdueRow {
  org_id: string;
  audit_id: string;
}

/**
 * Safety net for dead workers: modules whose heartbeat stopped become error/timeout, and audits past
 * their deadline are closed. Detection is cross-tenant (read-only SECURITY DEFINER functions through
 * withoutTenant); every change is applied per org through AuditInternalService under that tenant's RLS.
 * Each action re-checks state under a row lock, so running on several API instances is safe.
 */
@Injectable()
export class ReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReconcilerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DbService,
    private readonly audits: AuditInternalService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), RECONCILE_INTERVAL_MS);
    this.timer.unref(); // never keep the process alive just for this
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Never throws: a failure is logged and the next tick tries again. */
  async tick(): Promise<void> {
    if (this.running) return; // a slow pass must not overlap the next
    this.running = true;
    try {
      const heartbeatTimeout = Number(process.env.HEARTBEAT_TIMEOUT_SECONDS);
      const timeoutSeconds =
        Number.isInteger(heartbeatTimeout) && heartbeatTimeout > 0
          ? heartbeatTimeout
          : AUDIT_DEFAULTS.HEARTBEAT_TIMEOUT_SECONDS;

      const { stale, overdue } = await this.db.withoutTenant(async (client) => {
        const s = await client.query<StaleRow>('SELECT org_id, audit_id, module_id FROM audit_find_stale_modules($1)', [
          timeoutSeconds,
        ]);
        const o = await client.query<OverdueRow>('SELECT org_id, audit_id FROM audit_find_overdue_audits()');
        return { stale: s.rows, overdue: o.rows };
      });

      for (const row of stale) {
        try {
          if (await this.audits.failStaleModule(row.org_id, row.audit_id, row.module_id)) {
            this.logger.warn(`Stale module ${row.module_id} of audit ${row.audit_id} marked as timed out`);
          }
        } catch (err) {
          this.logger.error(`Reconcile stale module failed: ${(err as Error).message}`);
        }
      }
      for (const row of overdue) {
        try {
          if (await this.audits.expireOverdueAudit(row.org_id, row.audit_id)) {
            this.logger.warn(`Overdue audit ${row.audit_id} closed`);
          }
        } catch (err) {
          this.logger.error(`Reconcile overdue audit failed: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.error(`Reconciler pass failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
