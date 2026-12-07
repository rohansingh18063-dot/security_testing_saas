import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  AUDIT_DEFAULTS,
  IMPLEMENTED_MODULES,
  buildAuditPlan,
  canTransitionAudit,
  canTransitionModule,
  type AuditCreateRequest,
  type AuditDto,
  type AuditListResponse,
  type AuditPlan,
  type AuditPlanRequest,
  type DetectionResponse,
  type DetectionResult,
  type TenantPolicy,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { PlanService } from '../billing/plan.service';
import { DbService } from '../db/db.service';
import { QueueService } from '../queue/queue.service';
import { AuditEventsService } from './events/audit-events.service';
import {
  AUDIT_COLUMNS,
  MODULE_COLUMNS,
  toAuditDto,
  toAuditSummaryDto,
  type AuditModuleRow,
  type AuditRow,
  type AuditSummaryRow,
} from './audits.mapper';

// What a user sees when a tenant has no org_policies row yet: everything risky is off.
const SAFE_POLICY: TenantPolicy = {
  modeBEnabled: false,
  liveScansEnabled: false,
  llmPolicy: 'zdr_only',
  hasVerifiedLiveTarget: false,
};

interface PlanContext {
  projectId: string;
  snapshotId: string;
  plan: AuditPlan;
}

interface PendingNotify {
  auditId: string;
  seq: number;
}

@Injectable()
export class AuditsService {
  private readonly logger = new Logger(AuditsService.name);

  constructor(
    private readonly db: DbService,
    private readonly events: AuditEventsService,
    private readonly queue: QueueService,
    // Phase 7c: plan quota. Optional so the Phase 1-2 specs (three-argument constructor) stay valid; a no-op while billing is off.
    @Optional() private readonly plans?: PlanService,
  ) {}

  /** POST /v1/audits/plan: pure preview, nothing is written. */
  async plan(user: AuthUser, req: AuditPlanRequest): Promise<AuditPlan> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      return (await this.computePlan(client, user, req)).plan;
    });
  }

  /**
   * POST /v1/audits. The plan is recomputed here; a client-supplied plan is never trusted.
   * Everything is written in one transaction; events and the queue job go out only after commit.
   */
  async create(user: AuthUser, req: AuditCreateRequest): Promise<AuditDto> {
    const notifies: PendingNotify[] = [];
    const dto = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const { projectId, snapshotId, plan } = await this.computePlan(client, user, req);
      // Quota check inside the same transaction, before anything is written (402 quota_exceeded). No-op while FEATURE_BILLING_ENABLED is off.
      await this.plans?.assertAuditRunAllowed(client, user.orgId);

      const ins = await client.query<{ id: string }>(
        `INSERT INTO audits (org_id, project_id, snapshot_id, created_by, profile, status, plan, queued_at, deadline_at)
         VALUES ($1, $2, $3, $4, $5, 'queued', $6::jsonb, now(), now() + make_interval(secs => $7))
         RETURNING id`,
        [user.orgId, projectId, snapshotId, user.userId, plan.profile, JSON.stringify(plan), auditTimeoutSeconds()],
      );
      const auditId = ins.rows[0]!.id;

      // One row per planned module. Modules that will not run are recorded as terminal at once:
      // never 'pending' (nothing would ever pick them up) and never 'completed' (honesty rule).
      for (const m of plan.willRun) {
        await client.query(
          `INSERT INTO audit_modules (org_id, audit_id, module_id, status) VALUES ($1, $2, $3, 'pending')`,
          [user.orgId, auditId, m.moduleId],
        );
      }
      for (const m of plan.willNotRun) {
        const status = m.reasonCode === 'stack_not_applicable' ? 'not_applicable' : 'not_assessed';
        await client.query(
          `INSERT INTO audit_modules (org_id, audit_id, module_id, status, reason_code, reason, finished_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())`,
          [user.orgId, auditId, m.moduleId, status, m.reasonCode, m.reason],
        );
      }

      const { seq } = await this.events.append(client, {
        orgId: user.orgId,
        auditId,
        type: 'audit.queued',
        payload: { profile: plan.profile },
      });
      notifies.push({ auditId, seq });

      const loaded = await this.load(client, auditId);
      return loaded!;
    });

    // After commit: wake SSE listeners, then hand the job to the queue.
    await this.notifyAll(notifies);
    try {
      await this.queue.enqueueAuditRun({ auditId: dto.id, orgId: user.orgId });
    } catch (err) {
      this.logger.error(`enqueue of audit ${dto.id} failed: ${(err as Error).message}`);
      await this.markEnqueueFailed(user, dto.id);
      throw new ServiceUnavailableException({
        code: 'queue_unavailable',
        message: 'The audit could not be queued. Please try again in a moment.',
      });
    }
    return dto;
  }

  async get(user: AuthUser, auditId: string): Promise<AuditDto> {
    const dto = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (client) =>
      this.load(client, auditId),
    );
    // Another org's audit is hidden by RLS, so it looks the same as a missing one.
    if (!dto) throw new NotFoundException('Audit not found');
    return dto;
  }

  async list(user: AuthUser, projectId?: string): Promise<AuditListResponse> {
    const rows = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<AuditSummaryRow>(
        `SELECT a.id, a.project_id, p.name AS project_name, a.profile, a.status, a.created_at, a.finished_at,
                (SELECT jsonb_object_agg(c.status, c.n)
                   FROM (SELECT m.status, count(*)::int AS n FROM audit_modules m
                          WHERE m.audit_id = a.id GROUP BY m.status) c) AS counts
           FROM audits a
           JOIN projects p ON p.id = a.project_id
          WHERE ($1::uuid IS NULL OR a.project_id = $1::uuid)
          ORDER BY a.created_at DESC
          LIMIT 200`,
        [projectId ?? null],
      );
      return res.rows;
    });
    return { audits: rows.map(toAuditSummaryDto) };
  }

  /**
   * POST /v1/audits/:id/cancel. Idempotent: a terminal audit or one already cancel-requested is
   * returned unchanged. A queued audit (no worker has it yet) is cancelled immediately; a running
   * one only gets the flag, and the worker stops at its next heartbeat.
   */
  async cancel(user: AuthUser, auditId: string): Promise<AuditDto> {
    const notifies: PendingNotify[] = [];
    const dto = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      // The row lock serialises us against the worker moving the audit queued -> running.
      const cur = await client.query<{ status: AuditRow['status']; cancel_requested: boolean }>(
        `SELECT status, cancel_requested FROM audits WHERE id = $1 FOR UPDATE`,
        [auditId],
      );
      const row = cur.rows[0];
      if (!row) return null;

      // Only created/queued/running audits can still be cancelled (canTransitionAudit says so).
      const cancellable = canTransitionAudit(row.status, 'cancelled');
      if (cancellable && !row.cancel_requested) {
        await client.query(`UPDATE audits SET cancel_requested = true WHERE id = $1`, [auditId]);
        const req = await this.events.append(client, { orgId: user.orgId, auditId, type: 'audit.cancel_requested' });
        notifies.push({ auditId, seq: req.seq });

        if ((row.status === 'queued' || row.status === 'created') && canTransitionAudit(row.status, 'cancelled')) {
          // pending -> cancelled is always a legal module transition; checked once for the whole set.
          if (canTransitionModule('pending', 'cancelled')) {
            await client.query(
              `UPDATE audit_modules SET status = 'cancelled', finished_at = now()
                WHERE audit_id = $1 AND status = 'pending'`,
              [auditId],
            );
          }
          await client.query(`UPDATE audits SET status = 'cancelled', finished_at = now() WHERE id = $1`, [auditId]);
          const done = await this.events.append(client, { orgId: user.orgId, auditId, type: 'audit.cancelled' });
          notifies.push({ auditId, seq: done.seq });
        }
      }
      return this.load(client, auditId);
    });
    if (!dto) throw new NotFoundException('Audit not found');
    await this.notifyAll(notifies);
    return dto;
  }

  /** GET /v1/projects/:id/detection */
  async detection(user: AuthUser, projectId: string): Promise<DetectionResponse> {
    const out = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const proj = await client.query<{ last_snapshot_id: string | null }>(
        `SELECT last_snapshot_id FROM projects WHERE id = $1 AND archived_at IS NULL`,
        [projectId],
      );
      if (proj.rows.length === 0) return null;
      const snapshotId = proj.rows[0]!.last_snapshot_id;
      if (!snapshotId) return { detection: null, snapshotId: null };
      return { detection: await this.loadDetection(client, snapshotId), snapshotId };
    });
    if (!out) throw new NotFoundException('Project not found');
    return out;
  }

  // ---- helpers -----------------------------------------------------------------------------

  private async computePlan(
    client: PoolClient,
    user: AuthUser,
    req: AuditPlanRequest,
  ): Promise<PlanContext> {
    const proj = await client.query<{ last_snapshot_id: string | null }>(
      `SELECT last_snapshot_id FROM projects WHERE id = $1 AND archived_at IS NULL`,
      [req.projectId],
    );
    if (proj.rows.length === 0) throw new NotFoundException('Project not found');

    let snapshotId = req.snapshotId ?? proj.rows[0]!.last_snapshot_id;
    if (!snapshotId) {
      throw new ConflictException({
        code: 'no_snapshot',
        message: 'This project has no accepted upload yet. Upload your code first.',
      });
    }
    if (req.snapshotId) {
      // An explicit snapshot must belong to this project (RLS already hides other orgs').
      const snap = await client.query<{ id: string }>(
        `SELECT id FROM snapshots WHERE id = $1 AND project_id = $2`,
        [req.snapshotId, req.projectId],
      );
      if (snap.rows.length === 0) throw new NotFoundException('Snapshot not found');
      snapshotId = snap.rows[0]!.id;
    }

    const detection = await this.loadDetection(client, snapshotId);
    const policy = await this.loadPolicy(client, user.orgId);
    const plan = buildAuditPlan({
      profile: req.profile,
      requestedModules: req.modules,
      detection,
      policy,
      implemented: IMPLEMENTED_MODULES,
    });
    return { projectId: req.projectId, snapshotId, plan };
  }

  private async loadDetection(client: PoolClient, snapshotId: string): Promise<DetectionResult | null> {
    const res = await client.query<{ detected: DetectionResult }>(
      `SELECT detected FROM snapshot_detections WHERE snapshot_id = $1`,
      [snapshotId],
    );
    return res.rows[0]?.detected ?? null;
  }

  private async loadPolicy(client: PoolClient, orgId: string): Promise<TenantPolicy> {
    const res = await client.query<{
      mode_b_enabled: boolean;
      live_scans_enabled: boolean;
      llm_policy: TenantPolicy['llmPolicy'];
    }>(`SELECT mode_b_enabled, live_scans_enabled, llm_policy FROM org_policies WHERE org_id = $1`, [orgId]);
    const r = res.rows[0];
    // Phase 5a: a live target counts only when the platform flag is on, the org opted in, no org kill switch is active and a
    // verified, unexpired target exists. This only decides whether live modules are PLANNED; the live guard (lease) still
    // re-checks everything at run time.
    const hasVerifiedLiveTarget = await this.hasUsableLiveTarget(client, orgId);
    if (!r) return { ...SAFE_POLICY, hasVerifiedLiveTarget };
    return {
      modeBEnabled: r.mode_b_enabled,
      liveScansEnabled: r.live_scans_enabled,
      llmPolicy: r.llm_policy,
      hasVerifiedLiveTarget,
    };
  }

  private async hasUsableLiveTarget(client: PoolClient, orgId: string): Promise<boolean> {
    if (process.env.FEATURE_LIVE_SCAN_ENABLED !== 'true') return false;
    const res = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM live_org_settings s
           JOIN live_targets t ON t.org_id = s.org_id
          WHERE s.org_id = $1 AND s.live_opt_in AND NOT s.kill_active
            AND t.status = 'verified' AND t.verification_expires_at > now()
       ) AS ok`,
      [orgId],
    );
    return res.rows[0]?.ok === true;
  }

  private async load(client: PoolClient, auditId: string): Promise<AuditDto | null> {
    const a = await client.query<AuditRow>(`SELECT ${AUDIT_COLUMNS} FROM audits a WHERE a.id = $1`, [auditId]);
    if (a.rows.length === 0) return null;
    const m = await client.query<AuditModuleRow>(
      `SELECT ${MODULE_COLUMNS} FROM audit_modules m WHERE m.audit_id = $1 ORDER BY m.module_id`,
      [auditId],
    );
    return toAuditDto(a.rows[0]!, m.rows);
  }

  private async notifyAll(items: PendingNotify[]): Promise<void> {
    for (const n of items) {
      try {
        await this.events.notify(n.auditId, n.seq);
      } catch (err) {
        // Stored events are the source of truth; SSE clients catch up by replay.
        this.logger.warn(`notify failed for audit ${n.auditId}: ${(err as Error).message}`);
      }
    }
  }

  /** Enqueue failed after commit: do not leave a 'queued' audit that nothing will ever run. */
  private async markEnqueueFailed(user: AuthUser, auditId: string): Promise<void> {
    const notifies: PendingNotify[] = [];
    try {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
        const cur = await client.query<{ status: AuditRow['status'] }>(
          `SELECT status FROM audits WHERE id = $1 FOR UPDATE`,
          [auditId],
        );
        if (cur.rows[0]?.status !== 'queued' || !canTransitionAudit('queued', 'failed')) return;
        await client.query(
          `UPDATE audit_modules SET status = 'cancelled', finished_at = now()
            WHERE audit_id = $1 AND status = 'pending'`,
          [auditId],
        );
        await client.query(
          `UPDATE audits SET status = 'failed', finished_at = now(), error_message = $2 WHERE id = $1`,
          [auditId, 'The audit could not be added to the work queue.'],
        );
        const ev = await this.events.append(client, { orgId: user.orgId, auditId, type: 'audit.failed' });
        notifies.push({ auditId, seq: ev.seq });
      });
      await this.notifyAll(notifies);
    } catch (err) {
      this.logger.error(`could not mark audit ${auditId} failed: ${(err as Error).message}`);
    }
  }
}

function auditTimeoutSeconds(): number {
  const n = Number.parseInt(process.env.AUDIT_TIMEOUT_SECONDS ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : AUDIT_DEFAULTS.AUDIT_TIMEOUT_SECONDS;
}
