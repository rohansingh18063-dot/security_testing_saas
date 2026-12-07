import { BadRequestException, Body, Controller, ForbiddenException, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { InternalAiBudgetRequestSchema, InternalAiCompleteRequestSchema } from '@audit/shared';
import type { AiBudgetStatusDto, LlmResult } from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import type { WorkerTokenPayload } from '../worker-auth/worker-token';
import { AiEnabledGuard } from './ai-enabled.guard';
import { LlmGatewayService } from './llm-gateway.service';

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    // Field paths and messages only, never submitted values (prompts may contain customer text).
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return parsed.data;
}

function aiWorker(req: WorkerRequest): WorkerTokenPayload {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
  return req.worker;
}

/**
 * A token bound to an audit (auditId in the token) may only spend that audit's budget: a request naming another audit is
 * refused, and a request naming none is attributed to the token's audit. A token without auditId is org-level.
 */
function bindAudit(w: WorkerTokenPayload, requested: string | undefined): string | undefined {
  if (w.auditId === undefined) return requested;
  if (requested !== undefined && requested !== w.auditId) throw new ForbiddenException('Token does not match audit');
  return w.auditId;
}

/**
 * INTERNAL routes for workers that need a model call. Block /v1/internal/* at the reverse proxy for public traffic: the worker
 * token is defence in depth, not a substitute for network isolation. No SessionGuard (no user): authentication is the signed
 * x-worker-token with scope 'ai' ('ai' is a NEW scope the integrator adds to worker-token.ts); @SkipCsrf because no cookie.
 * orgId ALWAYS comes from the token, never the body. The gateway still enforces the org opt-in, tier, redaction and budgets,
 * so a worker cannot bypass any of it. FEATURE_AI_ENABLED off -> 503 ai_disabled (first guard).
 */
@Controller('internal/ai')
@SkipCsrf()
@UseGuards(AiEnabledGuard, WorkerTokenGuard)
export class AiInternalController {
  constructor(private readonly gateway: LlmGatewayService) {}

  /** POST /v1/internal/ai/complete -> LlmResult. The body is a reply derived from customer code: no-store. */
  @Post('complete')
  @WorkerScope('ai')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async complete(@Req() req: WorkerRequest, @Body() body: unknown): Promise<LlmResult> {
    const parsed = parse(InternalAiCompleteRequestSchema, body);
    const w = aiWorker(req);
    return this.gateway.complete({ ...parsed, orgId: w.orgId, auditId: bindAudit(w, parsed.auditId) });
  }

  /** POST /v1/internal/ai/budget -> { allowed, state, tokensRemaining, costMicrosRemaining }. Reserves nothing. */
  @Post('budget')
  @WorkerScope('ai')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async budget(@Req() req: WorkerRequest, @Body() body: unknown): Promise<AiBudgetStatusDto> {
    const parsed = parse(InternalAiBudgetRequestSchema, body);
    const w = aiWorker(req);
    return this.gateway.budgetStatus(w.orgId, bindAudit(w, parsed.auditId));
  }
}
