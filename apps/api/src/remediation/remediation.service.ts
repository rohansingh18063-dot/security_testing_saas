import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  PATCH_LIMITS,
  canTransition,
  decideVerificationOutcome,
  isApproverRole,
  type ApprovalDto,
  type ApprovePatchRequest,
  type FixTemplateSummary,
  type NewDependency,
  type PatchDto,
  type PatchEfficacy,
  type PatchEfficacyResponse,
  type PatchEventDto,
  type PatchState,
  type ProposeAiPatchRequest,
  type ProposeTemplatePatchRequest,
  type RejectPatchRequest,
  type RemediationStatusDto,
  type RollbackPatchRequest,
  type ValidationReport,
  type VerificationDto,
  type VerificationResultRequest,
  type VerifyFixJobSpec,
  type VerifyRequestedResponse,
} from '@audit/shared';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { assertAiEnabled, assertWriteEnabled, MODE_B_GATE, remediationFlags, VERIFY_FIX_QUEUE, type ModeBGate, type VerifyFixQueue } from './remediation.config';
import { runTemplate, TemplateError, TemplateRegistry, type FindingContext } from './fix-templates';
import { PatchGeneratorService } from './patch-generator.service';
import { buildPatchBundle } from './patch-bundle';
import { validatePatch, type ValidateOutput } from './patch-validator';
import { SNAPSHOT_FILE_SOURCE, type SnapshotFileSource } from './snapshot-file-source';

export const TEMPLATE_REGISTRY = Symbol('TEMPLATE_REGISTRY');
const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

// ------------------------------------------------------------------ rows
interface FindingRow {
  id: string;
  project_id: string;
  module_id: string;
  rule_id: string;
  title: string;
  description: string | null;
  status: string;
  file_path: string | null;
  line: number | null;
  cwe: string[];
  package_ecosystem: string | null;
  package_name: string | null;
  installed_version: string | null;
  fixed_version: string | null;
  fingerprint: string;
  last_seen_audit_id: string | null;
  snapshot_id: string | null;
  source_type: 'zip' | 'github';
}

interface PatchRow {
  id: string;
  project_id: string;
  finding_id: string;
  snapshot_id: string;
  origin: 'template' | 'ai';
  template_id: string | null;
  state: PatchState;
  delivery: 'zip_bundle' | 'pull_request';
  diff: string;
  diff_sha256: string;
  files_touched: string[];
  additions: number;
  deletions: number;
  rationale: string;
  new_dependencies: NewDependency[];
  validation_status: 'pending' | 'passed' | 'failed';
  validation: ValidationReport | null;
  requires_extra_path_ack: boolean;
  failed_reason: string | null;
  created_by: string;
  created_at: Date | string;
  applied_at: Date | string | null;
  verified_at: Date | string | null;
  rolled_back_at: Date | string | null;
}

const PATCH_COLS = `id, project_id, finding_id, snapshot_id, origin, template_id, state, delivery, diff, diff_sha256, files_touched,
  additions, deletions, rationale, new_dependencies, validation_status, validation, requires_extra_path_ack, failed_reason,
  created_by, created_at, applied_at, verified_at, rolled_back_at`;

const iso = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString());
const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

/** Maps a trigger/constraint violation from 0024 to a clean HTTP error. Our own RAISE texts contain no data. */
function mapDbError(e: unknown): never {
  const code = (e as { code?: string })?.code;
  if (code === '23514') throw new ConflictException((e as Error).message.slice(0, 200));
  if (code === '23505') throw new ConflictException('This finding already has a patch in progress.');
  throw e;
}

function requireApprover(user: AuthUser): void {
  // The DB trigger re-checks against org_members; this gives a fast, clear 403 first.
  if (!isApproverRole(user.role as string)) throw new ForbiddenException('Only an owner or admin can do this.');
}

@Injectable()
export class RemediationService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(TEMPLATE_REGISTRY) private readonly templates: TemplateRegistry,
    @Inject(SNAPSHOT_FILE_SOURCE) private readonly files: SnapshotFileSource,
    @Inject(PatchGeneratorService) private readonly generator: PatchGeneratorService,
    @Inject(MODE_B_GATE) private readonly modeB: ModeBGate,
    @Inject(VERIFY_FIX_QUEUE) private readonly queue: VerifyFixQueue,
  ) {}

  // ---------------------------------------------------------------- status / templates
  status(): RemediationStatusDto {
    return {
      featureEnabled: true,
      aiPatchesEnabled: remediationFlags.aiEnabled(),
      modeBEnabled: remediationFlags.modeBEnabled(),
      remediationWriteEnabled: remediationFlags.writeEnabled(),
      templates: this.templates.summaries(),
    };
  }

  async templatesFor(user: AuthUser, findingId: string): Promise<FixTemplateSummary[]> {
    const f = await this.db.withTenant(user, (c) => this.loadFinding(c, user.orgId, findingId));
    const matching = new Set(this.templates.matching({ moduleId: f.module_id, ruleId: f.rule_id }).map((t) => t.id));
    return this.templates.summaries().filter((t) => matching.has(t.id));
  }

  // ---------------------------------------------------------------- propose
  async proposeFromTemplate(user: AuthUser, req: ProposeTemplatePatchRequest): Promise<PatchDto> {
    if (req.delivery === 'pull_request') assertWriteEnabled();
    const f = await this.db.withTenant(user, (c) => this.loadFinding(c, user.orgId, req.findingId));
    this.assertPatchable(f, req.delivery);
    const tpl = this.templates.get(req.templateId);
    if (!tpl) throw new NotFoundException('Unknown fix template.');

    // Templates read their own file(s) lazily, one snapshot pass per distinct path.
    const cache = new Map<string, string | null>();
    const read = async (p: string): Promise<string | null> => {
      if (!cache.has(p)) cache.set(p, (await this.files.readFiles(user.orgId, f.snapshot_id as string, [p])).get(p) ?? null);
      return cache.get(p) as string | null;
    };
    let produced;
    try {
      produced = await runTemplate(tpl, toContext(f), req.params, read);
    } catch (e) {
      if (e instanceof TemplateError) throw new UnprocessableEntityException({ code: `template_${e.code}`, message: e.message });
      throw e;
    }

    // Same validator as AI patches: a template bug must not become a bad patch.
    const v = await validatePatch({
      diff: produced.diff,
      origin: 'template',
      findingFilePath: f.file_path,
      allowedPaths: new Set(produced.files.map((x) => x.path)),
      contextText: '',
      read,
    });
    return this.store(user, f, v, produced.diff, {
      origin: 'template',
      templateId: tpl.id,
      promptVersion: null,
      rationale: produced.rationale,
      delivery: req.delivery,
    });
  }

  async proposeFromAi(user: AuthUser, req: ProposeAiPatchRequest): Promise<PatchDto> {
    assertAiEnabled(); // before any DB or LLM work
    if (req.delivery === 'pull_request') assertWriteEnabled();
    const f = await this.db.withTenant(user, (c) => this.loadFinding(c, user.orgId, req.findingId));
    this.assertPatchable(f, req.delivery);
    if (!f.file_path) throw new UnprocessableEntityException({ code: 'no_file', message: 'The finding has no file location.' });

    const fileMap = await this.files.readFiles(user.orgId, f.snapshot_id as string, [f.file_path]);
    const text = fileMap.get(f.file_path) ?? null;
    if (text === null) throw new UnprocessableEntityException({ code: 'file_not_found', message: 'The file is not available as text in the audited snapshot.' });

    const gen = await this.generator.generate(user.orgId, f.last_seen_audit_id ?? undefined, { id: f.id, moduleId: f.module_id, ruleId: f.rule_id, title: f.title, description: f.description, filePath: f.file_path, line: f.line, cwe: f.cwe }, text);
    if (!gen.ok) throw new UnprocessableEntityException({ code: `ai_${gen.reason}`, message: gen.message });

    const v = await validatePatch({
      diff: gen.diff,
      origin: 'ai',
      findingFilePath: f.file_path,
      allowedPaths: new Set([f.file_path]),
      contextText: gen.contextText,
      read: async (p) => (p === f.file_path ? text : null),
      limits: { maxDiffBytes: PATCH_LIMITS.maxAiDiffBytes, maxFiles: PATCH_LIMITS.maxAiFiles, maxChangedLines: PATCH_LIMITS.maxChangedLines },
    });
    return this.store(user, f, v, gen.diff, {
      origin: 'ai',
      templateId: null,
      promptVersion: gen.promptVersion,
      rationale: `AI-generated suggestion for "${f.title.slice(0, 200)}" (rule ${f.rule_id.slice(0, 100)}) in ${f.file_path.slice(0, 200)}. It passed automatic safety checks but has not been tested. Review every line.`,
      delivery: req.delivery,
    });
  }

  private assertPatchable(f: FindingRow, delivery: 'zip_bundle' | 'pull_request'): void {
    if (f.snapshot_id === null) throw new ConflictException('The audited snapshot for this finding is not available.');
    if (!['open', 'reopened', 'acknowledged'].includes(f.status)) throw new ConflictException('Only open findings can be patched.');
    if (delivery === 'pull_request' && f.source_type !== 'github') throw new BadRequestException('Pull requests need a GitHub project. Use the patch file for ZIP projects.');
  }

  /** Persists a validated patch as 'proposed', or a metadata-only 'failed' row when validation failed. */
  private async store(
    user: AuthUser,
    f: FindingRow,
    v: ValidateOutput,
    diff: string,
    meta: { origin: 'template' | 'ai'; templateId: string | null; promptVersion: string | null; rationale: string; delivery: 'zip_bundle' | 'pull_request' },
  ): Promise<PatchDto> {
    const failed = v.report.status === 'failed';
    // A failed patch keeps NO diff text: it may contain a secret, an injection payload or nonsense, and it is never shown.
    const storedDiff = failed ? '' : diff;
    const firstFail = v.report.checks.find((c) => !c.ok && !c.skipped);
    const id = await this.db
      .withTenant(user, async (c) => {
        const r = await c.query<{ id: string }>(
          `INSERT INTO remediation_patches
             (org_id, project_id, finding_id, snapshot_id, origin, template_id, prompt_version, llm_call_id, state, delivery,
              diff, diff_sha256, files_touched, additions, deletions, rationale, new_dependencies, validation_status, validation,
              requires_extra_path_ack, failed_reason, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb,$19,$20,$21)
           RETURNING id`,
          [
            user.orgId,
            f.project_id,
            f.id,
            f.snapshot_id,
            meta.origin,
            meta.templateId,
            meta.promptVersion,
            failed ? 'failed' : 'proposed',
            meta.delivery,
            storedDiff,
            sha256(storedDiff),
            failed ? [] : v.filesTouched,
            failed ? 0 : v.additions,
            failed ? 0 : v.deletions,
            meta.rationale.slice(0, PATCH_LIMITS.maxRationaleChars),
            JSON.stringify(failed ? [] : v.newDependencies),
            failed ? 'failed' : 'passed',
            JSON.stringify(v.report),
            !failed && v.report.requiresExtraPathAck,
            failed ? `Validation failed: ${(firstFail?.message ?? 'a safety check failed').slice(0, 400)}` : null,
            user.userId,
          ],
        );
        return r.rows[0]!.id;
      })
      .catch(mapDbError);
    return this.get(user, id);
  }

  // ---------------------------------------------------------------- read
  async list(user: AuthUser, q: { projectId?: string; findingId?: string }): Promise<PatchDto[]> {
    return this.db.withTenant(user, async (c) => {
      const r = await c.query<PatchRow>(
        `SELECT ${PATCH_COLS} FROM remediation_patches
          WHERE org_id = $1 AND ($2::uuid IS NULL OR project_id = $2) AND ($3::uuid IS NULL OR finding_id = $3)
          ORDER BY created_at DESC LIMIT 200`,
        [user.orgId, q.projectId ?? null, q.findingId ?? null],
      );
      return this.hydrate(c, user.orgId, r.rows);
    });
  }

  async get(user: AuthUser, id: string): Promise<PatchDto> {
    return this.db.withTenant(user, async (c) => {
      const r = await c.query<PatchRow>(`SELECT ${PATCH_COLS} FROM remediation_patches WHERE id = $1 AND org_id = $2`, [id, user.orgId]);
      if (r.rows.length === 0) throw new NotFoundException('Patch not found.');
      return (await this.hydrate(c, user.orgId, r.rows))[0]!;
    });
  }

  async events(user: AuthUser, id: string): Promise<PatchEventDto[]> {
    return this.db.withTenant(user, async (c) => {
      const r = await c.query<{ id: string; patch_id: string; event_type: string; from_state: PatchState | null; to_state: PatchState | null; actor_user_id: string; detail: Record<string, unknown>; created_at: Date | string }>(
        `SELECT id, patch_id, event_type, from_state, to_state, actor_user_id, detail, created_at
           FROM remediation_events WHERE patch_id = $1 AND org_id = $2 ORDER BY created_at, id`,
        [id, user.orgId],
      );
      return r.rows.map((e) => ({ id: e.id, patchId: e.patch_id, eventType: e.event_type, fromState: e.from_state, toState: e.to_state, actorUserId: e.actor_user_id, detail: e.detail, createdAt: iso(e.created_at) as string }));
    });
  }

  private async hydrate(c: PoolClient, orgId: string, rows: PatchRow[]): Promise<PatchDto[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const appr = await c.query<{ id: string; patch_id: string; decision: 'approved' | 'rejected'; approved_by: string; approver_role: 'owner' | 'admin'; reason: string; dependency_ack: boolean; extra_path_ack: boolean; diff_sha256: string; created_at: Date | string }>(
      `SELECT id, patch_id, decision, approved_by, approver_role, reason, dependency_ack, extra_path_ack, diff_sha256, created_at
         FROM remediation_approvals WHERE org_id = $1 AND patch_id = ANY($2::uuid[]) ORDER BY created_at DESC`,
      [orgId, ids],
    );
    const ver = await c.query<{ id: string; patch_id: string; outcome: VerificationDto['outcome']; rescan_run_id: string | null; finding_present: boolean | null; new_findings_count: number | null; tests_status: VerificationDto['testsStatus']; tests_total: number | null; tests_failed: number | null; mode_b_used: boolean; created_at: Date | string }>(
      `SELECT DISTINCT ON (patch_id) id, patch_id, outcome, rescan_run_id, finding_present, new_findings_count, tests_status,
              tests_total, tests_failed, mode_b_used, created_at
         FROM remediation_verifications WHERE org_id = $1 AND patch_id = ANY($2::uuid[]) ORDER BY patch_id, created_at DESC`,
      [orgId, ids],
    );
    const ev = ver.rows.length
      ? await c.query<{ verification_id: string; kind: VerificationDto['evidence'][number]['kind']; ref: string | null; detail: Record<string, unknown> }>(
          'SELECT verification_id, kind, ref, detail FROM remediation_verification_evidence WHERE org_id = $1 AND verification_id = ANY($2::uuid[])',
          [orgId, ver.rows.map((v) => v.id)],
        )
      : { rows: [] };
    const apprBy = new Map<string, ApprovalDto>();
    for (const a of appr.rows) {
      // Newest first: keep the newest per patch, but an 'approved' decision wins over an older reject (cannot co-exist anyway).
      if (!apprBy.has(a.patch_id)) apprBy.set(a.patch_id, { id: a.id, patchId: a.patch_id, decision: a.decision, approvedBy: a.approved_by, approverRole: a.approver_role, reason: a.reason, dependencyAck: a.dependency_ack, extraPathAck: a.extra_path_ack, diffSha256: a.diff_sha256, createdAt: iso(a.created_at) as string });
    }
    const verBy = new Map<string, VerificationDto>();
    for (const v of ver.rows) {
      verBy.set(v.patch_id, {
        id: v.id,
        patchId: v.patch_id,
        outcome: v.outcome,
        rescanRunId: v.rescan_run_id,
        findingPresent: v.finding_present,
        newFindingsCount: v.new_findings_count,
        testsStatus: v.tests_status,
        testsTotal: v.tests_total,
        testsFailed: v.tests_failed,
        modeBUsed: v.mode_b_used,
        evidence: ev.rows.filter((e) => e.verification_id === v.id).map((e) => ({ kind: e.kind, ref: e.ref, detail: e.detail })),
        createdAt: iso(v.created_at) as string,
      });
    }
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      findingId: r.finding_id,
      snapshotId: r.snapshot_id,
      origin: r.origin,
      aiLabel: r.origin === 'ai' ? ('AI-generated' as const) : null,
      templateId: r.template_id,
      state: r.state,
      delivery: r.delivery,
      diff: r.validation_status === 'passed' ? r.diff : '', // never show a diff that did not pass validation
      diffSha256: r.diff_sha256,
      filesTouched: r.files_touched,
      additions: r.additions,
      deletions: r.deletions,
      rationale: r.rationale,
      newDependencies: r.new_dependencies,
      validationStatus: r.validation_status,
      validation: r.validation,
      failedReason: r.failed_reason,
      createdBy: r.created_by,
      createdAt: iso(r.created_at) as string,
      appliedAt: iso(r.applied_at),
      verifiedAt: iso(r.verified_at),
      rolledBackAt: iso(r.rolled_back_at),
      approval: apprBy.get(r.id) ?? null,
      verification: verBy.get(r.id) ?? null,
    }));
  }

  // ---------------------------------------------------------------- approval workflow
  async approve(user: AuthUser, id: string, req: ApprovePatchRequest): Promise<PatchDto> {
    requireApprover(user);
    await this.db
      .withTenant(user, async (c) => {
        const p = await this.lockPatch(c, user.orgId, id);
        if (p.state !== 'proposed') throw new ConflictException('Only a proposed patch can be approved.');
        if (p.validation_status !== 'passed') throw new ConflictException('A patch that failed validation cannot be approved.');
        if (req.diffSha256 !== p.diff_sha256) throw new ConflictException('The patch changed since you reviewed it. Reload and review again.');
        if (p.new_dependencies.length > 0 && !req.dependencyAck) throw new BadRequestException('This patch changes dependencies: tick the dependency confirmation to approve.');
        if (p.requires_extra_path_ack && !req.extraPathAck) throw new BadRequestException('This patch edits a sensitive file: tick the extra confirmation to approve.');
        await c.query(
          `INSERT INTO remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, dependency_ack, extra_path_ack, diff_sha256)
           VALUES ($1,$2,'approved',$3,$4,$5,$6,$7,$8)`,
          [user.orgId, id, user.userId, user.role, req.reason, req.dependencyAck, req.extraPathAck, req.diffSha256],
        );
        await this.setState(c, id, 'approved', null);
      })
      .catch(mapDbError);
    return this.get(user, id);
  }

  async reject(user: AuthUser, id: string, req: RejectPatchRequest): Promise<PatchDto> {
    requireApprover(user);
    await this.db
      .withTenant(user, async (c) => {
        const p = await this.lockPatch(c, user.orgId, id);
        if (p.state !== 'proposed') throw new ConflictException('Only a proposed patch can be rejected.');
        await c.query(
          `INSERT INTO remediation_approvals (org_id, patch_id, decision, approved_by, approver_role, reason, diff_sha256)
           VALUES ($1,$2,'rejected',$3,$4,$5,$6)`,
          [user.orgId, id, user.userId, user.role, req.reason, p.diff_sha256],
        );
        await this.setState(c, id, 'failed', 'Rejected by a reviewer.');
      })
      .catch(mapDbError);
    return this.get(user, id);
  }

  /** The person confirms they applied the patch themselves (ZIP delivery). PR delivery is marked by 4c, not by hand. */
  async markApplied(user: AuthUser, id: string): Promise<PatchDto> {
    requireApprover(user);
    await this.applyState(user, id, { bySystem: false });
    return this.get(user, id);
  }

  /** For 4c (pull-request delivery): called after the PR exists. Still needs the DB-level approval to be present. */
  async markAppliedBySystem(orgId: string, id: string): Promise<void> {
    assertWriteEnabled();
    await this.applyState({ userId: SYSTEM_USER_ID, orgId } as AuthUser, id, { bySystem: true });
  }

  private async applyState(user: AuthUser, id: string, o: { bySystem: boolean }): Promise<void> {
    await this.db
      .withTenant(user, async (c) => {
        const p = await this.lockPatch(c, user.orgId, id);
        if (p.state !== 'approved') throw new ConflictException('A patch can be marked applied only after it was approved.');
        if (!o.bySystem && p.delivery !== 'zip_bundle') throw new BadRequestException('This patch is delivered as a pull request; it is marked applied when the pull request is opened.');
        // The 0024 trigger refuses this UPDATE when the approval row is missing: the check above is not the only guard.
        await this.setState(c, id, 'applied', null);
      })
      .catch(mapDbError);
  }

  async rollback(user: AuthUser, id: string, req: RollbackPatchRequest): Promise<PatchDto> {
    requireApprover(user);
    await this.db
      .withTenant(user, async (c) => {
        const p = await this.lockPatch(c, user.orgId, id);
        if (!canTransition(p.state, 'rolled_back')) throw new ConflictException('This patch cannot be rolled back from its current state.');
        await c.query(
          `INSERT INTO remediation_events (org_id, patch_id, event_type, from_state, to_state, actor_user_id, detail) VALUES ($1,$2,'rollback_reason',$3,'rolled_back',$4,$5::jsonb)`,
          [user.orgId, id, p.state, user.userId, JSON.stringify({ reason: req.reason })],
        );
        // For pull-request delivery 4c closes the PR / reverts the branch when it sees the rolled_back event.
        await this.setState(c, id, 'rolled_back', null);
      })
      .catch(mapDbError);
    return this.get(user, id);
  }

  private async lockPatch(c: PoolClient, orgId: string, id: string): Promise<PatchRow> {
    const r = await c.query<PatchRow>(`SELECT ${PATCH_COLS} FROM remediation_patches WHERE id = $1 AND org_id = $2 FOR UPDATE`, [id, orgId]);
    if (r.rows.length === 0) throw new NotFoundException('Patch not found.');
    return r.rows[0]!;
  }

  private async setState(c: PoolClient, id: string, to: PatchState, failedReason: string | null): Promise<void> {
    // Lifecycle timestamps are set by the trigger. Only the whitelisted columns are granted to audit_app.
    await c.query('UPDATE remediation_patches SET state = $2, failed_reason = $3 WHERE id = $1', [id, to, failedReason]);
  }

  // ---------------------------------------------------------------- verification
  async requestVerification(user: AuthUser, id: string): Promise<VerifyRequestedResponse> {
    requireApprover(user);
    const p = await this.db.withTenant(user, (c) => this.lockPatch(c, user.orgId, id));
    if (p.state !== 'applied') throw new ConflictException('Only an applied patch can be verified.');
    // Mode B (customer code execution) needs the flag, the org opt-in and a recorded gate acknowledgement: all inside the port.
    const modeB = remediationFlags.modeBEnabled() && (await this.modeB.allowedForOrg(user.orgId));
    await this.db.withTenant(user, (c) =>
      c.query(`INSERT INTO remediation_events (org_id, patch_id, event_type, actor_user_id, detail) VALUES ($1,$2,'verification_requested',$3,$4::jsonb)`, [user.orgId, id, user.userId, JSON.stringify({ testsWillRun: modeB })]),
    );
    await this.queue.enqueue({ patchId: id, orgId: user.orgId, snapshotId: p.snapshot_id, modeB });
    return { queued: true, testsWillRun: modeB };
  }

  /** Internal: what the worker needs. The diff is applied HERE; the worker only receives final file contents. */
  async getJobSpec(orgId: string, patchId: string, tokenSnapshotId: string): Promise<VerifyFixJobSpec> {
    return this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
      const p = await this.lockPatchForWorker(c, orgId, patchId, tokenSnapshotId);
      if (p.state !== 'applied') throw new ConflictException('The patch is not awaiting verification.');
      const f = await c.query<{ fingerprint: string; module_id: string; project_id: string; object_key: string }>(
        `SELECT f.fingerprint, f.module_id, f.project_id, s.object_key
           FROM findings f JOIN snapshots s ON s.id = $3
          WHERE f.id = $1 AND f.org_id = $2`,
        [p.finding_id, orgId, p.snapshot_id],
      );
      if (f.rows.length === 0) throw new NotFoundException('Finding not found.');
      const row = f.rows[0]!;
      const base = await this.files.readFiles(orgId, p.snapshot_id, p.files_touched);
      const { parseUnifiedDiff, applyDiff } = await import('./unified-diff');
      const parsed = parseUnifiedDiff(p.diff, { maxBytes: PATCH_LIMITS.maxDiffBytes, maxFiles: PATCH_LIMITS.maxFiles });
      const patched = await applyDiff(parsed, async (path) => base.get(path) ?? null);
      // Baseline for "no new findings": every fingerprint the project knows for the re-scanned modules.
      const moduleIds = Array.from(new Set([row.module_id, '06']));
      const fp = await c.query<{ fingerprint: string }>('SELECT fingerprint FROM findings WHERE project_id = $1 AND org_id = $2 AND module_id = ANY($3::text[])', [row.project_id, orgId, moduleIds]);
      return {
        patchId,
        findingFingerprint: row.fingerprint,
        findingModuleId: row.module_id,
        snapshotObjectKey: row.object_key,
        files: [...patched.entries()].map(([path, v]) => ({ path, content: v.after })),
        baselineFingerprints: fp.rows.map((x) => x.fingerprint),
        moduleIds,
      };
    });
  }

  /**
   * Internal: records the worker's facts. The OUTCOME IS RECOMPUTED HERE from the facts; the worker does not get to
   * declare 'verified'. Finding status is deliberately NOT touched: only a real audit of real code can resolve a finding.
   */
  async recordVerification(orgId: string, req: VerificationResultRequest, tokenSnapshotId: string): Promise<{ outcome: string; state: PatchState }> {
    // Re-check the gate at record time: a Mode B claim without a current gate is downgraded to "tests not run".
    const modeBAllowed = remediationFlags.modeBEnabled() && (await this.modeB.allowedForOrg(orgId));
    let testsStatus = req.testsStatus;
    if (!modeBAllowed || !req.modeBUsed) testsStatus = testsStatus === 'unavailable' ? 'unavailable' : 'not_run';
    // "Passed" with zero tests is not a pass: no tests => fix_applied, never verified.
    if (testsStatus === 'passed' && (req.testsTotal ?? 0) === 0) testsStatus = 'not_run';
    if (testsStatus === 'passed' && (req.testsFailed ?? 0) > 0) testsStatus = 'failed';
    const modeBUsed = testsStatus === 'passed' || testsStatus === 'failed';

    const outcome = decideVerificationOutcome({
      rescanCompleted: req.rescanCompleted && req.rescanRunId !== null,
      findingPresent: req.findingPresent,
      newFindingsCount: req.newFindingsCount,
      testsStatus,
      baselineTestsPassed: req.baselineTestsPassed,
    });

    return this.db
      .withTenant({ orgId, userId: SYSTEM_USER_ID }, async (c) => {
        const p = await this.lockPatchForWorker(c, orgId, req.patchId, tokenSnapshotId);
        if (p.state !== 'applied') throw new ConflictException('The patch is not awaiting verification.');
        const v = await c.query<{ id: string }>(
          `INSERT INTO remediation_verifications (org_id, patch_id, outcome, rescan_run_id, finding_present, new_findings_count, tests_status, tests_total, tests_failed, mode_b_used)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [orgId, req.patchId, outcome, req.rescanRunId, req.rescanCompleted ? req.findingPresent : null, req.rescanCompleted ? req.newFindingsCount : null, testsStatus, testsStatus === 'passed' || testsStatus === 'failed' ? req.testsTotal : null, testsStatus === 'passed' || testsStatus === 'failed' ? req.testsFailed : null, modeBUsed],
        );
        const vid = v.rows[0]!.id;
        const ev = async (kind: string, ref: string | null, detail: Record<string, unknown>): Promise<void> => {
          await c.query('INSERT INTO remediation_verification_evidence (org_id, verification_id, patch_id, kind, ref, detail) VALUES ($1,$2,$3,$4,$5,$6::jsonb)', [orgId, vid, req.patchId, kind, ref, JSON.stringify(detail)]);
        };
        // Evidence rows are written only for facts that are true. 'verified' needs all four (DB trigger).
        if (req.rescanCompleted && req.rescanRunId) {
          await ev('rescan', req.rescanRunId, { modulesRescanned: true });
          if (!req.findingPresent) await ev('finding_absent', req.rescanRunId, {});
          if (req.newFindingsCount === 0) await ev('no_new_findings', req.rescanRunId, { newFindings: 0 });
        }
        if (testsStatus === 'passed' || testsStatus === 'failed') {
          await ev('tests', req.sandboxRunId, { status: testsStatus, total: req.testsTotal, failed: req.testsFailed });
        }
        let state: PatchState = 'applied';
        if (outcome === 'verified') {
          await this.setState(c, req.patchId, 'verified', null);
          state = 'verified';
        } else if (outcome === 'finding_remains' || outcome === 'regressed' || outcome === 'new_findings') {
          const why = outcome === 'finding_remains' ? 'The re-scan still reports this finding.' : outcome === 'regressed' ? 'Tests that passed before now fail.' : 'The re-scan found new findings introduced by the patch.';
          await this.setState(c, req.patchId, 'failed', why);
          state = 'failed';
        }
        return { outcome, state };
      })
      .catch(mapDbError);
  }

  /** Worker calls: the token is bound to ONE snapshot, so it cannot act on another patch of the same org. */
  private async lockPatchForWorker(c: PoolClient, orgId: string, id: string, tokenSnapshotId: string): Promise<PatchRow> {
    const p = await this.lockPatch(c, orgId, id);
    if (p.snapshot_id !== tokenSnapshotId) throw new ForbiddenException('Token does not match this patch.');
    return p;
  }

  // ---------------------------------------------------------------- efficacy
  async efficacy(user: AuthUser, projectId?: string): Promise<PatchEfficacyResponse> {
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
    return this.db.withTenant(user, async (c) => ({
      allTime: await this.efficacyWindow(c, user.orgId, projectId ?? null, null, 'all_time'),
      last90Days: await this.efficacyWindow(c, user.orgId, projectId ?? null, since, 'last_90_days'),
    }));
  }

  private async efficacyWindow(c: PoolClient, orgId: string, projectId: string | null, since: string | null, window: PatchEfficacy['window']): Promise<PatchEfficacy> {
    // Latest verification per patch. 'decided' = verification gave a definite answer; fix_applied/error are NOT decided.
    const r = await c.query<{ decided: string; verified: string; regressed: string; fix_applied: string }>(
      `WITH latest AS (
         SELECT DISTINCT ON (patch_id) patch_id, outcome FROM remediation_verifications WHERE org_id = $1 ORDER BY patch_id, created_at DESC)
       SELECT count(*) FILTER (WHERE l.outcome IN ('verified','finding_remains','regressed','new_findings')) AS decided,
              count(*) FILTER (WHERE l.outcome = 'verified') AS verified,
              count(*) FILTER (WHERE l.outcome = 'regressed') AS regressed,
              count(*) FILTER (WHERE l.outcome = 'fix_applied' AND p.state = 'applied') AS fix_applied
         FROM remediation_patches p JOIN latest l ON l.patch_id = p.id
        WHERE p.org_id = $1 AND ($2::uuid IS NULL OR p.project_id = $2) AND ($3::timestamptz IS NULL OR p.created_at >= $3)`,
      [orgId, projectId, since],
    );
    const decided = Number(r.rows[0]!.decided);
    const verified = Number(r.rows[0]!.verified);
    const regressed = Number(r.rows[0]!.regressed);
    const pct = (n: number): number | null => (decided === 0 ? null : Math.round((n / decided) * 1000) / 10); // null = no data, never 0%
    return { window, patchesVerifiedOrFailed: decided, verified, regressed, verifiedPercent: pct(verified), regressionPercent: pct(regressed), fixAppliedUnverified: Number(r.rows[0]!.fix_applied) };
  }

  // ---------------------------------------------------------------- ZIP delivery
  async bundle(user: AuthUser, ids: string[]): Promise<{ zip: Buffer; fileName: string }> {
    if (ids.length === 0 || ids.length > 20) throw new BadRequestException('Choose between 1 and 20 patches.');
    const patches = await this.db.withTenant(user, async (c) => {
      const r = await c.query<PatchRow & { finding_title: string }>(
        `SELECT p.id, p.project_id, p.finding_id, p.snapshot_id, p.origin, p.template_id, p.state, p.delivery, p.diff, p.diff_sha256, p.files_touched,
                p.additions, p.deletions, p.rationale, p.new_dependencies, p.validation_status, p.validation, p.requires_extra_path_ack, p.failed_reason,
                p.created_by, p.created_at, p.applied_at, p.verified_at, p.rolled_back_at, f.title AS finding_title
           FROM remediation_patches p JOIN findings f ON f.id = p.finding_id
          WHERE p.org_id = $1 AND p.id = ANY($2::uuid[])`,
        [user.orgId, ids],
      );
      const dtos = await this.hydrate(c, user.orgId, r.rows);
      return dtos.map((d) => ({ d, title: r.rows.find((x) => x.id === d.id)?.finding_title ?? 'Finding' }));
    });
    if (patches.length !== new Set(ids).size) throw new NotFoundException('Patch not found.');
    for (const { d } of patches) {
      // A bundle of an unapproved patch would invite applying it without review: approved states only.
      if (!['approved', 'applied', 'verified'].includes(d.state) || d.delivery !== 'zip_bundle') {
        throw new ConflictException('Only approved patches with file delivery can be downloaded.');
      }
    }
    return buildPatchBundle(
      patches.map(({ d, title }) => ({
        id: d.id,
        title,
        origin: d.origin,
        state: d.state,
        diff: d.diff,
        diffSha256: d.diffSha256,
        files: d.filesTouched,
        rationale: d.rationale,
        verificationOutcome: d.verification?.outcome ?? null,
        approvedBy: d.approval?.approvedBy ?? null,
      })),
    );
  }

  // ---------------------------------------------------------------- shared lookups
  private async loadFinding(c: PoolClient, orgId: string, findingId: string): Promise<FindingRow> {
    const r = await c.query<FindingRow>(
      `SELECT f.id, f.project_id, f.module_id, f.rule_id, f.title, f.description, f.status, f.file_path, f.line, f.cwe,
              f.package_ecosystem, f.package_name, f.installed_version, f.fixed_version, f.fingerprint, f.last_seen_audit_id,
              a.snapshot_id, p.source_type
         FROM findings f
         JOIN projects p ON p.id = f.project_id
         LEFT JOIN audits a ON a.id = f.last_seen_audit_id
        WHERE f.id = $1 AND f.org_id = $2`,
      [findingId, orgId],
    );
    if (r.rows.length === 0) throw new NotFoundException('Finding not found.');
    return r.rows[0]!;
  }
}

function toContext(f: FindingRow): FindingContext {
  return {
    moduleId: f.module_id,
    ruleId: f.rule_id,
    filePath: f.file_path,
    line: f.line,
    packageEcosystem: f.package_ecosystem,
    packageName: f.package_name,
    installedVersion: f.installed_version,
    fixedVersion: f.fixed_version,
  };
}
