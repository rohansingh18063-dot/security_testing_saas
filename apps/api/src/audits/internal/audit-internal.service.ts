import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  AUDIT_DEFAULTS,
  RETRY,
  TERMINAL_AUDIT_STATUSES,
  TERMINAL_MODULE_STATUSES,
  canTransitionAudit,
  canTransitionModule,
  computeFinalStatus,
} from '@audit/shared';
import type {
  AuditEvent,
  AuditModuleStatus,
  AuditStatus,
  DetectResultRequest,
  FinishRequest,
  ModuleStatusResponse,
  ModuleStatusUpdate,
  RunSpec,
} from '@audit/shared';
import { DbService } from '../../db/db.service';
import { SYSTEM_USER_ID } from '../../ingest/ingest.service';
import { AuditEventsService } from '../events/audit-events.service';
import { AuditFinishHooksRegistry } from '../finish-hooks/audit-finish-hooks.registry';

const MAX_REASON_CHARS = 500;
const MAX_ERROR_CHARS = 1000;
const truncate = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

interface AuditLock {
  id: string;
  status: AuditStatus;
  cancel_requested: boolean;
  snapshot_id: string;
  project_id: string;
}

interface ModuleRow {
  id: string;
  module_id: string;
  status: AuditModuleStatus;
  attempts: number;
}

type EventType = AuditEvent['type'];

const isTerminalAuditStatus = (s: AuditStatus): boolean => TERMINAL_AUDIT_STATUSES.includes(s);
const isTerminalModuleStatus = (s: AuditModuleStatus): boolean => TERMINAL_MODULE_STATUSES.includes(s);

/**
 * The stream has no dedicated event for every terminal module state, so:
 * completed / not_applicable -> module.completed, not_assessed / skipped / cancelled -> module.not_assessed
 * (payload.status always carries the exact state), error -> module.error.
 */
function eventTypeForTerminal(status: AuditModuleStatus): EventType {
  if (status === 'error') return 'module.error';
  if (status === 'completed' || status === 'not_applicable') return 'module.completed';
  return 'module.not_assessed';
}

function envSeconds(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Worker-facing audit state changes. Every method runs in one withTenant transaction for the token's org. */
@Injectable()
export class AuditInternalService {
  private readonly logger = new Logger(AuditInternalService.name);

  constructor(
    private readonly db: DbService,
    private readonly events: AuditEventsService,
    private readonly finishHooks: AuditFinishHooksRegistry,
  ) {}

  // ---- detection ---------------------------------------------------------------------------------

  /** Idempotent: a repeated report for the same snapshot keeps the first stored detection. */
  async recordDetection(orgId: string, body: DetectResultRequest): Promise<void> {
    await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      // RLS makes another tenant's snapshot look missing.
      const snap = await client.query('SELECT 1 FROM snapshots WHERE id = $1 AND org_id = $2', [
        body.snapshotId,
        orgId,
      ]);
      if (snap.rowCount === 0) throw new NotFoundException('Snapshot not found');

      await client.query(
        `INSERT INTO snapshot_detections (snapshot_id, org_id, detector_version, detected)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (snapshot_id) DO NOTHING`,
        [body.snapshotId, orgId, body.detectorVersion, JSON.stringify(body.detected)],
      );

      // projects.detected_stack is a JSON array of technology names (migration 0006). Only projects whose
      // current snapshot is this one are touched, so a late report for an old snapshot cannot overwrite it.
      const stack = [
        ...new Set([...body.detected.languages.map((l) => l.name), ...body.detected.frameworks.map((f) => f.name)]),
      ];
      await client.query(
        'UPDATE projects SET detected_stack = $1::jsonb, updated_at = now() WHERE last_snapshot_id = $2 AND org_id = $3',
        [JSON.stringify(stack), body.snapshotId, orgId],
      );
    });
  }

  // ---- run spec ----------------------------------------------------------------------------------

  async getRunSpec(orgId: string, auditId: string): Promise<RunSpec> {
    const { spec, seqs } = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const seqs: number[] = [];
      const audit = await this.lockAudit(client, orgId, auditId);
      if (isTerminalAuditStatus(audit.status)) throw new ConflictException(`Audit already ${audit.status}`);
      if (audit.status === 'created') throw new ConflictException('Audit is not queued yet');

      if (audit.status === 'queued') {
        await client.query(
          `UPDATE audits SET status = 'running', started_at = now() WHERE id = $1 AND org_id = $2`,
          [auditId, orgId],
        );
        await this.emit(client, orgId, auditId, 'audit.started', {}, seqs);
      }

      const snap = await client.query<{
        object_key: string;
        history_object_key: string | null;
        history_commit_count: number | null;
      }>(
        'SELECT object_key, history_object_key, history_commit_count FROM snapshots WHERE id = $1 AND org_id = $2',
        [audit.snapshot_id, orgId],
      );
      if (!snap.rows[0]) throw new NotFoundException('Snapshot not found');

      // 'running' is included so a retried job (worker crash) can pick its unfinished module up again.
      const mods = await client.query<{ module_id: string }>(
        `SELECT module_id FROM audit_modules
          WHERE audit_id = $1 AND org_id = $2 AND status IN ('pending', 'running')
          ORDER BY module_id`,
        [auditId, orgId],
      );
      const spec: RunSpec = {
        orgId,
        auditId,
        snapshotObjectKey: snap.rows[0].object_key,
        // Phase 2: git history bundle of a GitHub snapshot (null for ZIP snapshots and when none was stored).
        // 'Truncated' = the history reached the commit cap, so only the most recent commits were fetched; a history
        // that is exactly the cap counts as truncated (the safe direction). Cap = the worker's GITHUB_HISTORY_MAX_COMMITS
        // when the API process sees it, else the worker default 20000 (open decision: store the flag instead).
        historyObjectKey: snap.rows[0].history_object_key ?? null,
        historyTruncated:
          snap.rows[0].history_commit_count !== null &&
          snap.rows[0].history_commit_count >= envSeconds('GITHUB_HISTORY_MAX_COMMITS', 20000),
        modules: mods.rows.map((r) => ({ moduleId: r.module_id })),
        limits: {
          moduleTimeoutSeconds: envSeconds('AUDIT_MODULE_TIMEOUT_SECONDS', AUDIT_DEFAULTS.MODULE_TIMEOUT_SECONDS),
          auditTimeoutSeconds: envSeconds('AUDIT_TIMEOUT_SECONDS', AUDIT_DEFAULTS.AUDIT_TIMEOUT_SECONDS),
        },
      };
      return { spec, seqs };
    });
    await this.notifyAll(auditId, seqs);
    return spec;
  }

  // ---- module status -----------------------------------------------------------------------------

  async updateModule(
    orgId: string,
    auditId: string,
    moduleId: string,
    update: ModuleStatusUpdate,
  ): Promise<ModuleStatusResponse> {
    if (update.status === 'error' && !update.errorKind) {
      throw new BadRequestException('errorKind is required when status is error');
    }

    const { response, seqs } = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const seqs: number[] = [];
      // Lock order is always audit row, then module row (AuditEventsService.append also locks the audit).
      const audit = await this.lockAudit(client, orgId, auditId);
      const res = await client.query<ModuleRow>(
        `SELECT id, module_id, status, attempts FROM audit_modules
          WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 FOR UPDATE`,
        [auditId, moduleId, orgId],
      );
      const mod = res.rows[0];
      if (!mod) throw new NotFoundException('Module not found');
      const response: ModuleStatusResponse = { cancelRequested: audit.cancel_requested };

      // Replays: a worker retrying its report must not fail or double-append.
      if (mod.status === update.status && (isTerminalModuleStatus(mod.status) || mod.status === 'running')) {
        if (mod.status === 'running') {
          // Repeated 'running' acts as a heartbeat: no new attempt, no new event.
          await client.query(`UPDATE audit_modules SET heartbeat_at = now() WHERE id = $1 AND org_id = $2`, [
            mod.id,
            orgId,
          ]);
        }
        return { response, seqs };
      }

      if (audit.status !== 'running') throw new ConflictException(`Audit is ${audit.status}, not running`);
      if (!canTransitionModule(mod.status, update.status)) {
        throw new ConflictException(`Illegal module transition ${mod.status} -> ${update.status}`);
      }

      const reasonCode = update.reasonCode ?? null;
      const reason = update.reason ? truncate(update.reason, MAX_REASON_CHARS) : null;
      const errorKind = update.errorKind ?? null;
      const errorMessage = update.errorMessage ? truncate(update.errorMessage, MAX_ERROR_CHARS) : null;

      if (update.status === 'running') {
        await client.query(
          `UPDATE audit_modules
              SET status = 'running', attempts = attempts + 1, started_at = now(), heartbeat_at = now(),
                  finished_at = NULL, error_kind = NULL, error_message = NULL
            WHERE id = $1 AND org_id = $2`,
          [mod.id, orgId],
        );
        await this.emit(client, orgId, auditId, 'module.started', { moduleId, attempt: mod.attempts + 1 }, seqs);
      } else if (update.status === 'pending') {
        // running -> pending is the retry path only, and only while attempts remain.
        if (mod.attempts >= RETRY.maxAttempts) throw new ConflictException('Retry attempts exhausted');
        await client.query(
          `UPDATE audit_modules
              SET status = 'pending', heartbeat_at = NULL, error_kind = $3, error_message = $4
            WHERE id = $1 AND org_id = $2`,
          [mod.id, orgId, errorKind, errorMessage],
        );
        await this.emit(
          client,
          orgId,
          auditId,
          'module.retrying',
          { moduleId, attempt: mod.attempts, errorKind },
          seqs,
        );
      } else {
        const summary = update.resultSummary ? JSON.stringify(update.resultSummary) : null;
        const finalReason = reason ?? (update.status === 'error' ? defaultErrorReason(errorKind) : null);
        await client.query(
          `UPDATE audit_modules
              SET status = $3, reason_code = $4, reason = $5, error_kind = $6, error_message = $7,
                  result_summary = $8::jsonb, finished_at = now()
            WHERE id = $1 AND org_id = $2`,
          [mod.id, orgId, update.status, reasonCode, finalReason, errorKind, errorMessage, summary],
        );
        await this.emit(
          client,
          orgId,
          auditId,
          eventTypeForTerminal(update.status),
          { moduleId, status: update.status, reasonCode, reason: finalReason, errorKind, attempts: mod.attempts },
          seqs,
        );
      }
      return { response, seqs };
    });
    await this.notifyAll(auditId, seqs);
    return response;
  }

  // ---- heartbeat ---------------------------------------------------------------------------------

  async heartbeat(orgId: string, auditId: string, moduleId?: string): Promise<{ cancelRequested: boolean }> {
    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      // No FOR UPDATE: heartbeats are frequent and must not queue behind event appends.
      const res = await client.query<{ cancel_requested: boolean }>(
        'SELECT cancel_requested FROM audits WHERE id = $1 AND org_id = $2',
        [auditId, orgId],
      );
      if (!res.rows[0]) throw new NotFoundException('Audit not found');
      if (moduleId) {
        await client.query(
          `UPDATE audit_modules SET heartbeat_at = now()
            WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 AND status = 'running'`,
          [auditId, moduleId, orgId],
        );
      }
      return { cancelRequested: res.rows[0].cancel_requested };
    });
  }

  // ---- finish ------------------------------------------------------------------------------------

  async finish(orgId: string, auditId: string, req: FinishRequest): Promise<void> {
    const seqs = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const seqs: number[] = [];
      const audit = await this.lockAudit(client, orgId, auditId);
      await this.finalizeLocked(
        client,
        orgId,
        audit,
        { orchestrationFailed: req.orchestrationFailed === true, errorMessage: req.errorMessage, mode: 'normal' },
        seqs,
      );
      return seqs;
    });
    await this.notifyAll(auditId, seqs);
  }

  // ---- reconciler entry points -------------------------------------------------------------------

  /** A running module whose worker stopped heartbeating becomes error/timeout. Re-checked under lock. */
  async failStaleModule(orgId: string, auditId: string, moduleId: string): Promise<boolean> {
    const heartbeatTimeout = envSeconds('HEARTBEAT_TIMEOUT_SECONDS', AUDIT_DEFAULTS.HEARTBEAT_TIMEOUT_SECONDS);
    const { changed, seqs } = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const seqs: number[] = [];
      const audit = await this.lockAudit(client, orgId, auditId);
      if (isTerminalAuditStatus(audit.status)) return { changed: false, seqs };
      // Re-check under the lock: a heartbeat may have landed since the cross-tenant scan.
      const res = await client.query<{ id: string; attempts: number }>(
        `SELECT id, attempts FROM audit_modules
          WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 AND status = 'running'
            AND (heartbeat_at IS NULL OR heartbeat_at < now() - make_interval(secs => $4))
          FOR UPDATE`,
        [auditId, moduleId, orgId, heartbeatTimeout],
      );
      if (!res.rows[0]) return { changed: false, seqs };
      const reason = 'Module worker stopped responding';
      await client.query(
        `UPDATE audit_modules
            SET status = 'error', error_kind = 'timeout', error_message = $3, reason = $3, finished_at = now()
          WHERE id = $1 AND org_id = $2`,
        [res.rows[0].id, orgId, reason],
      );
      await this.emit(
        client,
        orgId,
        auditId,
        'module.error',
        { moduleId, status: 'error', errorKind: 'timeout', reason, attempts: res.rows[0].attempts },
        seqs,
      );
      return { changed: true, seqs };
    });
    await this.notifyAll(auditId, seqs);
    return changed;
  }

  /** Past deadline_at: remaining modules are closed and the audit is finished through the normal logic. */
  async expireOverdueAudit(orgId: string, auditId: string): Promise<boolean> {
    const { changed, seqs } = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
      const seqs: number[] = [];
      const audit = await this.lockAudit(client, orgId, auditId);
      if (isTerminalAuditStatus(audit.status)) return { changed: false, seqs };
      await this.finalizeLocked(
        client,
        orgId,
        audit,
        { orchestrationFailed: false, errorMessage: 'Audit exceeded its time limit', mode: 'timeout' },
        seqs,
      );
      return { changed: true, seqs };
    });
    await this.notifyAll(auditId, seqs);
    return changed;
  }

  // ---- internals ---------------------------------------------------------------------------------

  private async lockAudit(client: PoolClient, orgId: string, auditId: string): Promise<AuditLock> {
    const res = await client.query<AuditLock>(
      'SELECT id, status, cancel_requested, snapshot_id, project_id FROM audits WHERE id = $1 AND org_id = $2 FOR UPDATE',
      [auditId, orgId],
    );
    if (!res.rows[0]) throw new NotFoundException('Audit not found');
    return res.rows[0];
  }

  /**
   * Closes modules that are still open, computes the final status from the module rows and writes it.
   * Idempotent: an already-terminal audit is left untouched.
   *  mode 'normal'  : worker called finish. Leftover pending -> skipped, leftover running -> error (infra);
   *                   if cancel was requested both become cancelled.
   *  mode 'timeout' : deadline passed. Pending -> cancelled, running -> error (timeout).
   */
  private async finalizeLocked(
    client: PoolClient,
    orgId: string,
    audit: AuditLock,
    opts: { orchestrationFailed: boolean; errorMessage?: string; mode: 'normal' | 'timeout' },
    seqs: number[],
  ): Promise<void> {
    if (isTerminalAuditStatus(audit.status)) return;

    const closeOpen = async (
      from: 'pending' | 'running',
      to: AuditModuleStatus,
      reasonCode: string,
      reason: string,
      errorKind: string | null,
    ): Promise<void> => {
      const res = await client.query<{ module_id: string; attempts: number }>(
        `UPDATE audit_modules
            SET status = $3, reason_code = $4, reason = $5, error_kind = $6, error_message = $7, finished_at = now()
          WHERE audit_id = $1 AND org_id = $2 AND status = $8
          RETURNING module_id, attempts`,
        [audit.id, orgId, to, reasonCode, reason, errorKind, errorKind ? reason : null, from],
      );
      for (const row of res.rows) {
        await this.emit(
          client,
          orgId,
          audit.id,
          eventTypeForTerminal(to),
          { moduleId: row.module_id, status: to, reasonCode, reason, errorKind, attempts: row.attempts },
          seqs,
        );
      }
    };

    if (audit.status === 'queued') {
      // Never started (worker never fetched the run spec): there is nothing to compute from.
      await closeOpen('pending', 'cancelled', 'audit_not_started', 'Audit ended before it started', null);
      const final: AuditStatus = audit.cancel_requested ? 'cancelled' : 'failed';
      await this.writeFinal(client, orgId, audit, final, opts.errorMessage ?? 'Audit ended before it started', seqs);
      return;
    }

    if (audit.cancel_requested) {
      await closeOpen('pending', 'cancelled', 'cancelled', 'Audit was cancelled', null);
      await closeOpen('running', 'cancelled', 'cancelled', 'Audit was cancelled', null);
    } else if (opts.mode === 'timeout') {
      await closeOpen('pending', 'cancelled', 'audit_timeout', 'Audit exceeded its time limit', null);
      await closeOpen('running', 'error', 'audit_timeout', 'Audit exceeded its time limit', 'timeout');
    } else {
      await closeOpen('pending', 'skipped', 'not_run', 'Audit finished before this module ran', null);
      await closeOpen('running', 'error', 'no_result', 'Worker finished without reporting a result', 'infra');
    }

    const mods = await client.query<{ status: AuditModuleStatus }>(
      'SELECT status FROM audit_modules WHERE audit_id = $1 AND org_id = $2',
      [audit.id, orgId],
    );
    const final = computeFinalStatus(mods.rows, {
      cancelRequested: audit.cancel_requested,
      orchestrationFailed: opts.orchestrationFailed,
    });
    await this.writeFinal(client, orgId, audit, final, opts.errorMessage ?? null, seqs);
  }

  private async writeFinal(
    client: PoolClient,
    orgId: string,
    audit: AuditLock,
    final: AuditStatus,
    errorMessage: string | null,
    seqs: number[],
  ): Promise<void> {
    if (!canTransitionAudit(audit.status, final)) {
      throw new ConflictException(`Illegal audit transition ${audit.status} -> ${final}`);
    }
    const stored = final === 'failed' || final === 'cancelled' ? errorMessage : null;
    await client.query(
      `UPDATE audits SET status = $3, finished_at = now(), error_message = $4 WHERE id = $1 AND org_id = $2`,
      [audit.id, orgId, final, stored ? truncate(stored, MAX_ERROR_CHARS) : null],
    );
    const type: EventType =
      final === 'failed' ? 'audit.failed' : final === 'cancelled' ? 'audit.cancelled' : 'audit.completed';
    await this.emit(client, orgId, audit.id, type, { status: final }, seqs);

    // Finish hooks (findings promotion = 10, checks + scores = 20, ...). Same transaction, tenant already
    // scoped on this client. Each hook runs in its own SAVEPOINT inside runAll, so a failing hook is rolled
    // back and logged by name only and can never block the audit from finishing.
    await this.finishHooks.runAll({
      client,
      orgId,
      auditId: audit.id,
      projectId: audit.project_id,
      snapshotId: audit.snapshot_id,
      finalStatus: final,
    });
  }

  private async emit(
    client: PoolClient,
    orgId: string,
    auditId: string,
    type: EventType,
    payload: Record<string, unknown>,
    seqs: number[],
  ): Promise<void> {
    const { seq } = await this.events.append(client, { orgId, auditId, type, payload });
    seqs.push(seq);
  }

  /** After commit only. notify() is best effort (events are durable), but never let it throw here. */
  private async notifyAll(auditId: string, seqs: number[]): Promise<void> {
    for (const seq of seqs) {
      try {
        await this.events.notify(auditId, seq);
      } catch (err) {
        this.logger.warn(`Event notify failed: ${(err as Error).message}`);
      }
    }
  }
}

function defaultErrorReason(kind: string | null): string {
  if (kind === 'timeout') return 'Module timed out';
  if (kind === 'infra') return 'Infrastructure error while running this module';
  return 'Module failed to run';
}
