import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { SANDBOX_LIMITS, SandboxResultRequestSchema, SANDBOX_COMMANDS } from '@audit/shared';
import type {
  PhaseResult,
  SandboxGateStatusDto,
  SandboxPhase,
  SandboxResultRequest,
  SandboxRunDto,
  SandboxRunRequest,
  SandboxRunStatus,
  SandboxStack,
  CoverageSummary,
  TestSummary,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';
import { deriveExecuteChecks } from './sandbox-checks';
import type { ExecCheckResult } from './sandbox-checks';
import { SandboxGateService } from './sandbox-gate.service';
import { SandboxQueueService } from './sandbox-queue.service';

interface RunRow {
  id: string;
  project_id: string;
  snapshot_id: string;
  stack: SandboxStack;
  phases: SandboxPhase[];
  requested_at: Date;
  status: SandboxRunStatus;
  finished_at: Date | null;
  runtime: 'docker' | 'gvisor' | 'firecracker' | null;
  r_phases: PhaseResult[] | null;
  r_tests: TestSummary | null;
  r_coverage: CoverageSummary | null;
  r_notes: string[] | null;
}

// Latest event per run via DISTINCT ON; results joined when present. All parameters bound.
const RUN_SELECT = `
  SELECT r.id, r.project_id, r.snapshot_id, r.stack, r.phases, r.requested_at,
         e.status, CASE WHEN e.status IN ('queued','running') THEN NULL ELSE e.created_at END AS finished_at,
         res.runtime, res.phases AS r_phases, res.tests AS r_tests, res.coverage AS r_coverage, res.notes AS r_notes
    FROM sandbox_runs r
    JOIN LATERAL (SELECT status, created_at FROM sandbox_run_events ev WHERE ev.run_id = r.id ORDER BY ev.id DESC LIMIT 1) e ON true
    LEFT JOIN sandbox_run_results res ON res.run_id = r.id`;

const NOTICE_VERSION_MAX = 40;

function toDto(r: RunRow): SandboxRunDto {
  return {
    id: r.id,
    projectId: r.project_id,
    snapshotId: r.snapshot_id,
    stack: r.stack,
    phases: r.phases,
    status: r.status,
    requestedAt: r.requested_at.toISOString(),
    finishedAt: r.finished_at ? r.finished_at.toISOString() : null,
    runtime: r.runtime,
    phaseResults: r.r_phases ?? [],
    tests: r.r_tests,
    coverage: r.r_coverage,
    notes: r.r_notes ?? [],
  };
}

async function audit(client: PoolClient, orgId: string, userId: string | null, action: string, runId: string | null, meta: Record<string, unknown>) {
  // Ids, counts and reason codes only; never commands, paths or output.
  await client.query(
    `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, metadata)
     VALUES ($1::uuid, $2::uuid, $3, $4, 'sandbox_run', $5::uuid, $6::jsonb)`,
    [orgId, userId, userId ? 'user' : 'system', action, runId, JSON.stringify(meta)],
  );
}

@Injectable()
export class SandboxService {
  constructor(
    private readonly db: DbService,
    private readonly gate: SandboxGateService,
    private readonly queue: SandboxQueueService,
    private readonly config: ConfigService,
  ) {}

  // ------------------------------------------------------------------ org-facing (session) operations

  gateStatus(user: AuthUser): Promise<SandboxGateStatusDto> {
    return this.gate.status(user.orgId, user.userId);
  }

  /** Owner-only (controller enforces @Roles('owner')). Append-only: opting out is a new row. */
  async setOptIn(user: AuthUser, enabled: boolean, noticeVersion: string): Promise<SandboxGateStatusDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      await c.query(
        'INSERT INTO sandbox_optins (org_id, enabled, notice_version, created_by) VALUES ($1::uuid, $2, $3, $4::uuid)',
        [user.orgId, enabled, noticeVersion.slice(0, NOTICE_VERSION_MAX), user.userId],
      );
      await audit(c, user.orgId, user.userId, enabled ? 'sandbox.opt_in' : 'sandbox.opt_out', null, { noticeVersion });
      return this.gate.statusWith(c, user.orgId);
    });
  }

  /** Records that the owner acknowledged the CURRENT G4 report reference. Refused when none is recorded. */
  async acknowledgeG4(user: AuthUser, noticeVersion: string): Promise<SandboxGateStatusDto> {
    const ref = this.gate.g4ReportRef();
    if (ref === null) throw new ConflictException('There is no recorded sandbox test report to acknowledge yet.');
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      await c.query(
        'INSERT INTO sandbox_g4_acks (org_id, g4_report_ref, notice_version, created_by) VALUES ($1::uuid, $2, $3, $4::uuid)',
        [user.orgId, ref, noticeVersion.slice(0, NOTICE_VERSION_MAX), user.userId],
      );
      await audit(c, user.orgId, user.userId, 'sandbox.g4_acknowledged', null, { noticeVersion });
      return this.gate.statusWith(c, user.orgId);
    });
  }

  /** Called behind SandboxGateGuard; the gate is checked AGAIN inside the transaction (no TOCTOU gap). */
  async requestRun(user: AuthUser, req: SandboxRunRequest): Promise<SandboxRunDto> {
    if (req.allowRegistryProxyForInstall && !this.config.get<string>('SANDBOX_REGISTRY_PROXY_URL')) {
      throw new BadRequestException('A package registry proxy is not configured, so installs must work offline.');
    }
    if (!SANDBOX_COMMANDS[req.stack]) throw new BadRequestException('Unknown stack');
    // De-duplicate and put phases in canonical order; build needs no explicit install request (the repo decides).
    const phases = (['install', 'build', 'test'] as const).filter((p) => req.phases.includes(p));
    for (const p of phases) if (SANDBOX_COMMANDS[req.stack][p] === null) throw new BadRequestException(`Phase '${p}' is not available for this stack`);

    const runId = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const status = await this.gate.statusWith(c, user.orgId);
      if (!status.allowed) throw new ForbiddenException(status.reason);
      const ref = this.gate.g4ReportRef();
      if (ref === null) throw new ForbiddenException(status.reason); // unreachable when allowed; defence in depth
      // Snapshot must belong to the project (RLS hides other orgs; the trigger also checks).
      const snap = await c.query('SELECT 1 FROM snapshots WHERE id = $1::uuid AND project_id = $2::uuid AND org_id = $3::uuid', [
        req.snapshotId,
        req.projectId,
        user.orgId,
      ]);
      if (snap.rowCount === 0) throw new NotFoundException('Snapshot not found');
      const ins = await c.query<{ id: string }>(
        `INSERT INTO sandbox_runs (org_id, project_id, snapshot_id, stack, phases, allow_registry_proxy, g4_report_ref, requested_by)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::text[], $6, $7, $8::uuid) RETURNING id`,
        [user.orgId, req.projectId, req.snapshotId, req.stack, phases, req.allowRegistryProxyForInstall, ref, user.userId],
      );
      const id = ins.rows[0]!.id;
      await c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status) VALUES ($1::uuid, $2::uuid, 'queued')`, [user.orgId, id]);
      await audit(c, user.orgId, user.userId, 'sandbox.run_requested', id, { stack: req.stack, phases, registryProxy: req.allowRegistryProxyForInstall });
      return id;
    });

    try {
      await this.queue.enqueue({ runId, orgId: user.orgId });
    } catch {
      await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, (c) =>
        c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status, reason) VALUES ($1::uuid, $2::uuid, 'error', 'enqueue_failed')`, [user.orgId, runId]),
      );
    }
    return this.getRun(user, runId);
  }

  async listRuns(user: AuthUser, projectId?: string): Promise<SandboxRunDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const res = await c.query<RunRow>(
        `${RUN_SELECT} WHERE r.org_id = $1::uuid AND ($2::uuid IS NULL OR r.project_id = $2::uuid) ORDER BY r.requested_at DESC LIMIT 50`,
        [user.orgId, projectId ?? null],
      );
      return res.rows.map(toDto);
    });
  }

  async getRun(user: AuthUser, runId: string): Promise<SandboxRunDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const res = await c.query<RunRow>(`${RUN_SELECT} WHERE r.org_id = $1::uuid AND r.id = $2::uuid`, [user.orgId, runId]);
      if (res.rowCount === 0) throw new NotFoundException('Run not found');
      return toDto(res.rows[0]!);
    });
  }

  /** Module 12 execute-mode check outcomes for a run (deterministic; see sandbox-checks.ts). */
  async executeChecks(user: AuthUser, runId: string): Promise<ExecCheckResult[]> {
    const run = await this.getRun(user, runId);
    const test = run.phaseResults.find((p) => p.phase === 'test');
    return deriveExecuteChecks({
      status: run.status,
      testPhaseRequested: run.phases.includes('test'),
      testPhaseExitCode: test?.exitCode ?? null,
      tests: run.tests,
      coverage: run.coverage,
    });
  }

  // ------------------------------------------------------------------ worker-facing (token) operations

  /**
   * Worker asks to start. Re-checks the gate (flag may have been turned off while queued), and only a run whose
   * latest event is 'queued' can be claimed: a duplicate job can never execute the same run twice.
   */
  async claim(orgId: string, runId: string) {
    // REVIEW FIX: the 'refused' event and audit row used to be written and then a throw inside the transaction rolled
    // them back, leaving the run 'queued' forever. The refusal is now committed first and the 403 is thrown after.
    let refused = false;
    const spec = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      // Serialise per run. (SELECT FOR UPDATE needs an UPDATE grant, which these append-only tables deliberately lack.)
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [runId]);
      const row = await c.query<{ status: SandboxRunStatus; stack: SandboxStack; phases: SandboxPhase[]; snapshot_id: string; allow_registry_proxy: boolean; object_key: string }>(
        `SELECT e.status, r.stack, r.phases, r.snapshot_id, r.allow_registry_proxy, s.object_key
           FROM sandbox_runs r
           JOIN snapshots s ON s.id = r.snapshot_id AND s.org_id = r.org_id
           JOIN LATERAL (SELECT status FROM sandbox_run_events ev WHERE ev.run_id = r.id ORDER BY ev.id DESC LIMIT 1) e ON true
          WHERE r.id = $1::uuid AND r.org_id = $2::uuid`,
        [runId, orgId],
      );
      if (row.rowCount === 0) throw new NotFoundException('Run not found');
      const run = row.rows[0]!;
      if (run.status !== 'queued') throw new ConflictException('Run is not queued');
      const gate = await this.gate.statusWith(c, orgId);
      if (!gate.allowed) {
        await c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status, reason) VALUES ($1::uuid, $2::uuid, 'refused', 'gate_closed')`, [orgId, runId]);
        await audit(c, orgId, null, 'sandbox.run_refused', runId, { reason: 'gate_closed' });
        refused = true;
        return null;
      }
      await c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status) VALUES ($1::uuid, $2::uuid, 'running')`, [orgId, runId]);
      await audit(c, orgId, null, 'sandbox.run_started', runId, { stack: run.stack });
      return {
        runId,
        stack: run.stack,
        phases: run.phases,
        snapshotObjectKey: run.object_key,
        allowRegistryProxy: run.allow_registry_proxy && !!this.config.get<string>('SANDBOX_REGISTRY_PROXY_URL'),
        registryProxyUrl: run.allow_registry_proxy ? (this.config.get<string>('SANDBOX_REGISTRY_PROXY_URL') ?? null) : null,
        limits: SANDBOX_LIMITS,
      };
    });
    // 403 body carries nothing about the gate internals beyond the reason code.
    if (refused || spec === null) throw new ForbiddenException('gate_closed');
    return spec;
  }

  /** Stores the parsed result of a 'running' run exactly once. Body is zod-validated by the controller. */
  async submitResult(orgId: string, runId: string, body: SandboxResultRequest): Promise<{ ok: true }> {
    const parsed = SandboxResultRequestSchema.parse(body);
    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      // Serialise per run. (SELECT FOR UPDATE needs an UPDATE grant, which these append-only tables deliberately lack.)
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [runId]);
      const cur = await c.query<{ status: SandboxRunStatus }>(
        `SELECT e.status FROM sandbox_runs r
           JOIN LATERAL (SELECT status FROM sandbox_run_events ev WHERE ev.run_id = r.id ORDER BY ev.id DESC LIMIT 1) e ON true
          WHERE r.id = $1::uuid AND r.org_id = $2::uuid`,
        [runId, orgId],
      );
      if (cur.rowCount === 0) throw new NotFoundException('Run not found');
      if (cur.rows[0]!.status !== 'running') throw new ConflictException('Run is not running');
      await c.query(
        `INSERT INTO sandbox_run_results (run_id, org_id, runtime, runtime_image_digest, phases, tests, coverage, notes)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8::text[])`,
        [runId, orgId, parsed.runtime, parsed.runtimeImageDigest, JSON.stringify(parsed.phases), parsed.tests ? JSON.stringify(parsed.tests) : null, parsed.coverage ? JSON.stringify(parsed.coverage) : null, parsed.notes],
      );
      await c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status) VALUES ($1::uuid, $2::uuid, $3)`, [orgId, runId, parsed.status]);
      await audit(c, orgId, null, 'sandbox.run_finished', runId, { status: parsed.status, runtime: parsed.runtime, phases: parsed.phases.length });
      return { ok: true as const };
    });
  }

  /** Worker reports an infrastructure failure before it could produce a result. */
  async markError(orgId: string, runId: string, reason: string): Promise<{ ok: true }> {
    const code = /^[a-z0-9_]{1,60}$/.test(reason) ? reason : 'worker_error';
    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      // Serialise per run. (SELECT FOR UPDATE needs an UPDATE grant, which these append-only tables deliberately lack.)
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [runId]);
      const cur = await c.query<{ status: SandboxRunStatus }>(
        `SELECT e.status FROM sandbox_runs r
           JOIN LATERAL (SELECT status FROM sandbox_run_events ev WHERE ev.run_id = r.id ORDER BY ev.id DESC LIMIT 1) e ON true
          WHERE r.id = $1::uuid AND r.org_id = $2::uuid`,
        [runId, orgId],
      );
      if (cur.rowCount === 0) throw new NotFoundException('Run not found');
      if (cur.rows[0]!.status !== 'running' && cur.rows[0]!.status !== 'queued') throw new ConflictException('Run already finished');
      await c.query(`INSERT INTO sandbox_run_events (org_id, run_id, status, reason) VALUES ($1::uuid, $2::uuid, 'error', $3)`, [orgId, runId, code]);
      await audit(c, orgId, null, 'sandbox.run_error', runId, { reason: code });
      return { ok: true as const };
    });
  }
}
