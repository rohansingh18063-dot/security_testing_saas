import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  AiAnnotationDto,
  AiBatchResultResponse,
  AiRunStateRequest,
  AiStopReason,
  AiTriagePlanResponse,
  LlmRequest,
  LlmResult,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { LlmGatewayService } from '../llm/llm-gateway.service';
import {
  AI_EXCLUDED_MODULES,
  CORRELATE_MAX_FINDINGS,
  MODEL_MAX_RETRIES,
  PROMPT_VERSIONS,
  TRIAGE_BATCH_MAX,
  TRIAGE_MAX_FINDINGS_PER_AUDIT,
} from './ai.constants';
import { AiAnnotationsRepository, type AnnotationMeta } from './ai-annotations.repository';
import { AiContextBuilder, inputHashFor } from './ai-context.builder';
import { AI_DISABLED_MESSAGE, isAiEnabled } from './ai-flags';
import {
  validateCorrelation,
  validateExplanation,
  validateNarrative,
  validateTriage,
} from './ai-output.validator';
import { promptSeed } from './prompt-safety';
import {
  buildCorrelationPrompt,
  buildExplanationPrompt,
  buildNarrativePrompt,
  buildTriagePrompt,
  toLlmRequest,
  type BuiltPrompt,
} from './prompts';
import type { AiContextBundle, ValidatedAnnotation, ValidationResult } from './ai.types';

/** Worker/hook actions have no user; RLS only needs a UUID-shaped user id (same as the GitHub internal service). */
export const AI_SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

/** On-demand explanations per user per hour (on top of the gateway's per-audit and per-org budgets). */
const EXPLAIN_PER_USER_PER_HOUR = 30;

/** Thrown inside this service to unwind a batch when nothing further can succeed. */
class AiStop extends Error {
  constructor(readonly reason: AiStopReason) {
    super(reason);
  }
}

/**
 * Maps a gateway failure to a stop reason. Only the error CODE is read, never the message (it may carry provider
 * text). Anything unrecognised is rethrown: it is a transient failure and the job retry handles it.
 * TODO(pin on first install): align these code names with the error class of workstream 3a (LlmGatewayService).
 */
export function classifyGatewayError(err: unknown): AiStopReason | null {
  const code = String((err as { code?: unknown } | null)?.code ?? '').toLowerCase();
  // Reviewer fix: 3a's real codes (llm.errors.ts). 'redaction_blocked' and 'output_rejected' affect ONE item only and must
  // never stop the batch (the old substring match on 'blocked' turned a single redaction block into policy_blocked).
  if (code === 'redaction_blocked' || code === 'output_rejected' || code === 'invalid_request') return null;
  if (code === 'standard_not_accepted' || code === 'ai_not_enabled_for_org') return 'policy_blocked';
  if (code.includes('budget')) return 'budget_exhausted';
  if (code.includes('policy') || code.includes('tier') || code.includes('blocked') || code.includes('not_allowed')) return 'policy_blocked';
  if (code.includes('disabled')) return 'feature_disabled';
  return null;
}

type Called<T> = { ok: true; value: T; result: LlmResult } | { ok: false; kind: 'invalid' | 'blocked'; reason: string };

/**
 * Orchestrates AI triage. Hard guarantees (tested in ai-immutability.spec.ts and ai-triage.service.spec.ts):
 *  - every method refuses to run while FEATURE_AI_ENABLED is off;
 *  - the only tables written are ai_annotations, ai_feedback and ai_triage_runs, through AiAnnotationsRepository;
 *  - nothing from a model reaches findings.severity, findings.status, check_results or scores;
 *  - a model answer that fails validation is dropped and the finding is untouched;
 *  - the gateway (workstream 3a) is the only way to reach a model; it applies policy tier, redaction, budgets, cache.
 * No database transaction is held open while waiting for a model: context is read in one short transaction and
 * results are written in another.
 */
@Injectable()
export class AiTriageService {
  private readonly logger = new Logger(AiTriageService.name);

  constructor(
    private readonly db: DbService,
    private readonly gateway: LlmGatewayService,
    private readonly ctx: AiContextBuilder,
    private readonly repo: AiAnnotationsRepository,
  ) {}

  private assertEnabled(): void {
    if (!isAiEnabled()) throw new ConflictException({ code: 'ai_disabled', message: AI_DISABLED_MESSAGE });
  }

  private tenant<T>(orgId: string, userId: string, fn: Parameters<DbService['withTenant']>[1]): Promise<T> {
    return this.db.withTenant({ orgId, userId }, fn) as Promise<T>;
  }

  // ------------------------------------------------------------------ plan
  async plan(orgId: string, auditId: string): Promise<AiTriagePlanResponse> {
    this.assertEnabled();
    const r = await this.tenant<Awaited<ReturnType<AiAnnotationsRepository['planCandidates']>>>(orgId, AI_SYSTEM_USER_ID, (c) =>
      this.repo.planCandidates(c, auditId, PROMPT_VERSIONS.triage, TRIAGE_MAX_FINDINGS_PER_AUDIT),
    );
    return {
      findingIds: r.ids,
      totalOpen: r.totalOpen,
      excludedModule06: r.excluded,
      alreadyAnnotated: r.alreadyAnnotated,
      cappedAt: r.ids.length >= TRIAGE_MAX_FINDINGS_PER_AUDIT ? TRIAGE_MAX_FINDINGS_PER_AUDIT : null,
    };
  }

  // ---------------------------------------------------------------- triage
  async triageBatch(orgId: string, auditId: string, findingIds: string[]): Promise<AiBatchResultResponse> {
    this.assertEnabled();
    if (findingIds.length > TRIAGE_BATCH_MAX) throw new BadRequestException('Too many findings in one batch');
    let created = 0;
    let invalid = 0;
    try {
      for (const id of findingIds) {
        const bundle = await this.tenant<AiContextBundle>(orgId, AI_SYSTEM_USER_ID, (c) =>
          this.ctx.build(c, { orgId, auditId, findingIds: [id] }),
        );
        if (bundle.findings.length !== 1) continue; // excluded module, or not an open finding of this audit
        const inputHash = inputHashFor(bundle, PROMPT_VERSIONS.triage);
        const seen = await this.tenant<boolean>(orgId, AI_SYSTEM_USER_ID, (c) =>
          this.repo.hasInput(c, { auditId, findingId: id, kind: 'triage', promptVersion: PROMPT_VERSIONS.triage, inputHash }),
        );
        if (seen) continue;
        const prompt = buildTriagePrompt(bundle, promptSeed(inputHash));
        const out = await this.callModel(orgId, auditId, id, 'triage', prompt, bundle, (t) => validateTriage(t, bundle, prompt.canary));
        if (!out.ok) {
          if (out.kind === 'invalid') invalid += 1;
          continue;
        }
        const ok = await this.store(orgId, auditId, [out.value], PROMPT_VERSIONS.triage, inputHash, out.result, null);
        created += ok;
      }
    } catch (e) {
      const stop = this.asStop(e);
      return { created, invalidOutput: invalid, stop };
    }
    return { created, invalidOutput: invalid, stop: null };
  }

  // ----------------------------------------------------------- correlation
  async correlate(orgId: string, auditId: string): Promise<AiBatchResultResponse> {
    this.assertEnabled();
    try {
      const ids = await this.tenant<string[]>(orgId, AI_SYSTEM_USER_ID, (c) =>
        this.repo.eligibleOpenIds(c, auditId, CORRELATE_MAX_FINDINGS),
      );
      if (ids.length < 2) return { created: 0, invalidOutput: 0, stop: null }; // nothing to group
      const bundle = await this.tenant<AiContextBundle>(orgId, AI_SYSTEM_USER_ID, (c) =>
        this.ctx.build(c, { orgId, auditId, findingIds: ids }),
      );
      if (bundle.findings.length < 2) return { created: 0, invalidOutput: 0, stop: null };
      const inputHash = inputHashFor(bundle, PROMPT_VERSIONS.correlation);
      const prompt = buildCorrelationPrompt(bundle, promptSeed(inputHash));
      const out = await this.callModel(orgId, auditId, undefined, 'correlate', prompt, bundle, (t) =>
        validateCorrelation(t, bundle, prompt.canary),
      );
      if (!out.ok) return { created: 0, invalidOutput: out.kind === 'invalid' ? 1 : 0, stop: null };
      const created = await this.store(orgId, auditId, out.value, PROMPT_VERSIONS.correlation, inputHash, out.result, null);
      return { created, invalidOutput: 0, stop: null };
    } catch (e) {
      return { created: 0, invalidOutput: 0, stop: this.asStop(e) };
    }
  }

  // ------------------------------------------------------------- narrative
  async narrate(orgId: string, auditId: string): Promise<AiBatchResultResponse> {
    this.assertEnabled();
    try {
      const { ids, facts, excluded } = await this.tenant<{
        ids: string[];
        facts: Awaited<ReturnType<AiAnnotationsRepository['narrativeFacts']>>;
        excluded: number;
      }>(orgId, AI_SYSTEM_USER_ID, async (c) => ({
        ids: await this.repo.eligibleOpenIds(c, auditId, 40),
        facts: await this.repo.narrativeFacts(c, auditId),
        excluded: (await this.repo.planCandidates(c, auditId, PROMPT_VERSIONS.triage, 1)).excluded,
      }));
      // No findings: the page shows a fixed engine-produced sentence instead. No model call, no cost.
      if (!facts || ids.length === 0) return { created: 0, invalidOutput: 0, stop: null };
      const bundle = await this.tenant<AiContextBundle>(orgId, AI_SYSTEM_USER_ID, (c) =>
        this.ctx.build(c, { orgId, auditId, findingIds: ids }),
      );
      if (bundle.findings.length === 0) return { created: 0, invalidOutput: 0, stop: null };
      const factsText =
        `audit status: ${facts.auditStatus}\n` +
        `open findings by severity: critical ${facts.openFindingsBySeverity.critical}, high ${facts.openFindingsBySeverity.high}, ` +
        `medium ${facts.openFindingsBySeverity.medium}, low ${facts.openFindingsBySeverity.low}, info ${facts.openFindingsBySeverity.info}\n` +
        `findings listed below: ${bundle.findings.length} of ${facts.totalOpenFindings} open (most severe first)` +
        (excluded > 0 ? `\n${excluded} findings from the secrets module are counted in the totals but are never shown to AI.` : '');
      const inputHash = inputHashFor(bundle, PROMPT_VERSIONS.narrative, factsText);
      const seen = await this.tenant<boolean>(orgId, AI_SYSTEM_USER_ID, (c) =>
        this.repo.hasInput(c, { auditId, findingId: null, kind: 'narrative', promptVersion: PROMPT_VERSIONS.narrative, inputHash }),
      );
      if (seen) return { created: 0, invalidOutput: 0, stop: null };
      const prompt = buildNarrativePrompt(bundle, factsText, promptSeed(inputHash));
      const out = await this.callModel(orgId, auditId, undefined, 'narrative', prompt, bundle, (t) =>
        validateNarrative(t, bundle, prompt.canary),
      );
      if (!out.ok) return { created: 0, invalidOutput: out.kind === 'invalid' ? 1 : 0, stop: null };
      const created = await this.store(orgId, auditId, [out.value], PROMPT_VERSIONS.narrative, inputHash, out.result, null);
      return { created, invalidOutput: 0, stop: null };
    } catch (e) {
      return { created: 0, invalidOutput: 0, stop: this.asStop(e) };
    }
  }

  // ------------------------------------------------------- on-demand explain
  /**
   * POST /v1/findings/:id/ai/explain. Takes no user text. Budgeted by the gateway and capped per user per hour.
   * Returns the stored annotation (a repeat call for unchanged input returns the existing one without a model call).
   */
  async explainOnDemand(user: AuthUser, findingId: string): Promise<AiAnnotationDto> {
    this.assertEnabled();
    const orgId = user.orgId;
    const prep = await this.tenant<
      | { kind: 'ok'; auditId: string; bundle: AiContextBundle; recent: number }
      | { kind: 'missing' | 'excluded' | 'no_audit' }
    >(orgId, user.userId, async (c) => {
      const f = await this.repo.findingSubject(c, findingId);
      if (!f) return { kind: 'missing' };
      if (AI_EXCLUDED_MODULES.includes(f.moduleId)) return { kind: 'excluded' };
      if (!f.lastAuditId) return { kind: 'no_audit' };
      const bundle = await this.ctx.build(c, { orgId, auditId: f.lastAuditId, findingIds: [findingId] });
      return { kind: 'ok', auditId: f.lastAuditId, bundle, recent: await this.repo.countRecentByUser(c, user.userId) };
    });
    if (prep.kind === 'missing') throw new NotFoundException('Finding not found');
    if (prep.kind === 'excluded') {
      throw new BadRequestException('Findings from the secrets module are never sent to AI. The masked finding itself is all that is shown.');
    }
    if (prep.kind === 'no_audit' || prep.bundle.findings.length !== 1) {
      throw new ConflictException('This finding has no recent audit data to explain.');
    }
    const { auditId, bundle } = prep;
    const inputHash = inputHashFor(bundle, PROMPT_VERSIONS.explanation);
    const existing = await this.tenant<AiAnnotationDto[]>(orgId, user.userId, (c) => this.repo.listForFinding(c, findingId, user.userId));
    const have = existing.find((a) => a.kind === 'explanation' && a.promptVersion === PROMPT_VERSIONS.explanation);
    const seen = have
      ? await this.tenant<boolean>(orgId, user.userId, (c) =>
          this.repo.hasInput(c, { auditId, findingId, kind: 'explanation', promptVersion: PROMPT_VERSIONS.explanation, inputHash }),
        )
      : false;
    if (have && seen) return have;
    if (prep.recent >= EXPLAIN_PER_USER_PER_HOUR) {
      throw new HttpException('You have asked for many explanations in the last hour. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const prompt = buildExplanationPrompt(bundle, promptSeed(inputHash));
    let out: Called<ValidatedAnnotation>;
    try {
      out = await this.callModel(orgId, auditId, findingId, 'explain', prompt, bundle, (t) => validateExplanation(t, bundle, prompt.canary));
    } catch (e) {
      const stop = this.asStop(e);
      if (stop === 'budget_exhausted') {
        throw new HttpException('The AI budget for this audit or organisation is used up. The deterministic result is unaffected.', HttpStatus.PAYMENT_REQUIRED);
      }
      throw new ConflictException('AI is not allowed for this organisation by its data policy.');
    }
    if (!out.ok) {
      throw new HttpException(
        out.kind === 'blocked'
          ? 'Some of the content could not be sent to AI safely, so no explanation was produced.'
          : 'The AI answer did not pass our checks and was discarded. The finding is unaffected. Please try again later.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    await this.store(orgId, auditId, [out.value], PROMPT_VERSIONS.explanation, inputHash, out.result, user.userId, user.userId);
    const stored = await this.tenant<AiAnnotationDto[]>(orgId, user.userId, (c) => this.repo.listForFinding(c, findingId, user.userId));
    const exp = stored.find((a) => a.kind === 'explanation');
    if (!exp) throw new ConflictException('Explanation could not be stored.');
    return exp;
  }

  // -------------------------------------------------------------- run state
  async recordWorkerState(orgId: string, auditId: string, body: AiRunStateRequest): Promise<void> {
    await this.tenant<void>(orgId, AI_SYSTEM_USER_ID, (c) =>
      this.repo.insertRun(c, {
        orgId,
        auditId,
        state: body.state,
        reasonCode: body.reasonCode ?? null,
        counts: body.counts as Record<string, number> | undefined,
      }),
    );
  }

  // ---------------------------------------------------------------- helpers
  private asStop(e: unknown): AiStopReason {
    if (e instanceof AiStop) return e.reason;
    if (e instanceof ConflictException) return 'feature_disabled';
    const mapped = classifyGatewayError(e);
    if (mapped) return mapped;
    throw e; // transient: let the job retry
  }

  /**
   * One gateway call with bounded correction retries. `validate` is the strict, context-checking validator.
   * Throws AiStop for budget/policy so the caller can stop the whole job; a redaction block affects only this item.
   */
  private async callModel<T>(
    orgId: string,
    auditId: string,
    findingId: string | undefined,
    purpose: LlmRequest['purpose'],
    prompt: BuiltPrompt,
    bundle: AiContextBundle,
    validate: (text: string) => ValidationResult<T>,
  ): Promise<Called<T>> {
    let correction: string | undefined;
    let lastReason = 'no attempt';
    for (let attempt = 0; attempt <= MODEL_MAX_RETRIES; attempt += 1) {
      let result: LlmResult;
      try {
        result = await this.gateway.complete(toLlmRequest(prompt, { orgId, auditId, findingId, purpose, bundle, correction }));
      } catch (e) {
        const reason = classifyGatewayError(e);
        if (reason) throw new AiStop(reason);
        // Per-item gateway refusals (3a throws; it never returns redaction.blocked === true). Skip this item, keep going.
        const gcode = String((e as { code?: unknown } | null)?.code ?? '');
        if (gcode === 'redaction_blocked') return { ok: false, kind: 'blocked', reason: 'redaction_blocked' };
        if (gcode === 'output_rejected' || gcode === 'invalid_request') return { ok: false, kind: 'invalid', reason: gcode };
        throw e;
      }
      // The gateway refused to send because redaction could not make the payload safe. Not retried.
      if (result.redaction.blocked) return { ok: false, kind: 'blocked', reason: 'redaction_blocked' };
      const v = validate(result.text);
      if (v.ok) return { ok: true, value: v.value, result };
      lastReason = v.reason;
      // The correction names the problem by field only; it never repeats the model's own text back.
      correction = `Your previous reply was rejected: ${v.reason}. Reply again with exactly one JSON object that follows the rules.`;
    }
    this.logger.warn(`AI output rejected after retries (purpose=${purpose})`); // purpose only, never content
    return { ok: false, kind: 'invalid', reason: lastReason };
  }

  /** Writes annotations through the append-only repository. Returns the number of NEW rows. */
  private async store(
    orgId: string,
    auditId: string,
    annotations: ValidatedAnnotation[],
    promptVersion: string,
    inputHash: string,
    result: LlmResult,
    createdBy: string | null,
    asUser: string = AI_SYSTEM_USER_ID,
  ): Promise<number> {
    const meta: AnnotationMeta = {
      model: result.model,
      promptVersion,
      policyTier: result.policyTier,
      inputHash,
      createdBy,
    };
    return this.tenant<number>(orgId, asUser, async (c) => {
      let n = 0;
      for (const a of annotations) {
        // Correlation writes one row per member: same input hash, distinct finding_id, so the unique key still holds.
        if (await this.repo.insert(c, orgId, auditId, a, meta)) n += 1;
      }
      return n;
    });
  }
}
