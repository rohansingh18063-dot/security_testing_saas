import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AI_LABEL,
  containsLikelySecret,
  type AiAvailability,
  type AiFeedbackRequest,
  type AiRunState,
  type AuditAiStatusResponse,
  type AuditNarrativeResponse,
  type FindingAiResponse,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { AI_EXCLUDED_MODULES } from './ai.constants';
import { AiAnnotationsRepository } from './ai-annotations.repository';
import { AI_DISABLED_MESSAGE, isAiEnabled } from './ai-flags';

type Run = { state: AiRunState; reasonCode: string | null; counts: Record<string, number> } | null;

/**
 * Plain-language reason why AI content is missing (or a note that it is present). Honest empty states:
 * "no AI note" never implies "no problem", and "not analysed" is never shown as "checked".
 */
export function availabilityFor(args: { enabled: boolean; hasContent: boolean; run: Run; excludedModule?: boolean }): AiAvailability {
  if (args.hasContent) {
    return { code: 'ok', message: 'The notes below are AI-generated. They are advice for a human reader and do not change this finding or its score.' };
  }
  if (args.excludedModule) {
    return {
      code: 'excluded_module',
      message: 'Findings about secrets are never sent to AI. Only the masked finding itself is shown.',
    };
  }
  if (!args.enabled) return { code: 'feature_disabled', message: AI_DISABLED_MESSAGE };
  const run = args.run;
  if (!run || run.state === 'queued' || run.state === 'running') {
    return { code: 'not_run_yet', message: 'AI has not analysed this yet. The deterministic result above is complete without it.' };
  }
  if (run.reasonCode === 'policy_blocked') {
    return { code: 'policy_blocked', message: 'Your organisation\'s data policy does not allow AI for this content, so it was not analysed.' };
  }
  if (run.reasonCode === 'budget_exhausted') {
    return { code: 'budget_exhausted', message: 'The AI budget was used up before this was analysed. It was NOT analysed by AI.' };
  }
  if (run.state === 'failed') {
    return { code: 'run_failed', message: 'The AI step failed for this audit. The deterministic result is unaffected.' };
  }
  return {
    code: 'not_assessed',
    message: 'AI did not produce a usable note for this item (answers that fail our checks are discarded). This says nothing about whether the finding is real.',
  };
}

/** Read paths and feedback for AI annotations. Reads only; the one write is the append-only feedback row. */
@Injectable()
export class AiReadService {
  constructor(
    private readonly db: DbService,
    private readonly repo: AiAnnotationsRepository,
  ) {}

  async forFinding(user: AuthUser, findingId: string): Promise<FindingAiResponse> {
    const enabled = isAiEnabled();
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const f = await this.repo.findingSubject(c, findingId);
      if (!f) throw new NotFoundException('Finding not found');
      const annotations = await this.repo.listForFinding(c, findingId, user.userId);
      const excludedModule = AI_EXCLUDED_MODULES.includes(f.moduleId);
      const run = f.lastAuditId ? await this.repo.latestRun(c, f.lastAuditId) : null;
      const hasExplanation = annotations.some((a) => a.kind === 'explanation');
      return {
        label: AI_LABEL,
        availability: availabilityFor({ enabled, hasContent: annotations.length > 0, run, excludedModule }),
        annotations,
        canRequestExplanation: enabled && !excludedModule && !hasExplanation && f.lastAuditId !== null,
      };
    });
  }

  async narrative(user: AuthUser, auditId: string): Promise<AuditNarrativeResponse> {
    const enabled = isAiEnabled();
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const facts = await this.repo.narrativeFacts(c, auditId);
      if (!facts) throw new NotFoundException('Audit not found');
      const narrative = await this.repo.latestNarrative(c, auditId, user.userId);
      const run = await this.repo.latestRun(c, auditId);
      return {
        label: AI_LABEL,
        availability: availabilityFor({ enabled, hasContent: narrative !== null, run }),
        // Facts are the engine's numbers, shown next to (never inside) the AI text.
        facts,
        narrative,
      };
    });
  }

  async status(user: AuthUser, auditId: string): Promise<AuditAiStatusResponse> {
    const enabled = isAiEnabled();
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      if ((await this.repo.auditStatus(c, auditId)) === null) throw new NotFoundException('Audit not found');
      const run = await this.repo.latestRun(c, auditId);
      const kinds = await this.repo.countByKind(c, auditId);
      const n = (k: string): number => run?.counts?.[k] ?? 0;
      return {
        label: AI_LABEL,
        availability: availabilityFor({ enabled, hasContent: Object.values(kinds).some((v) => v > 0), run }),
        state: run?.state ?? null,
        counts: {
          triaged: kinds.triage ?? 0,
          explained: kinds.explanation ?? 0,
          correlated: kinds.correlation ?? 0,
          skippedBudget: n('skippedBudget'),
          invalidOutput: n('invalidOutput'),
          redactionBlocked: n('redactionBlocked'),
        },
      };
    });
  }

  /** Thumbs + reason. The user id comes from the session; the free-text comment is screened for credentials. */
  async feedback(user: AuthUser, annotationId: string, body: AiFeedbackRequest, findingId?: string): Promise<{ ok: true }> {
    if (body.comment && containsLikelySecret(body.comment)) {
      // Never echo the text. The same screen protects what staff see in the metrics.
      throw new BadRequestException('The comment looks like it contains a credential. Please remove it and try again.');
    }
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      if (!(await this.repo.getById(c, annotationId, findingId))) throw new NotFoundException('AI note not found');
      await this.repo.insertFeedback(c, {
        orgId: user.orgId,
        annotationId,
        userId: user.userId,
        rating: body.rating,
        reason: body.reason ?? null,
        comment: body.comment && body.comment.length > 0 ? body.comment : null,
      });
    });
    return { ok: true };
  }
}
