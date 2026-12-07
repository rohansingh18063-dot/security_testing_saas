import { BadRequestException, Body, Controller, ForbiddenException, UseInterceptors, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { NoStoreInterceptor } from './no-store.interceptor';
import {
  AiRunStateRequestSchema,
  AiTriageBatchRequestSchema,
  type AiBatchResultResponse,
  type AiTriagePlanResponse,
} from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import type { WorkerTokenPayload } from '../worker-auth/worker-token';
import { AiWorkerEnabledGuard } from './ai-enabled.guard';
import { AiTriageService } from './ai-triage.service';

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    // Field paths and messages only, never submitted values.
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return parsed.data;
}

/** The token is bound to one audit. A token for another audit (or without a binding) is refused: fail closed. */
function aiWorker(req: WorkerRequest, auditId: string): WorkerTokenPayload {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // misconfiguration, fail closed
  if (!req.worker.auditId || req.worker.auditId !== auditId) throw new ForbiddenException('Token does not match audit');
  return req.worker;
}

/**
 * INTERNAL routes for the ai-triage worker job. Block /v1/internal/* at the reverse proxy for public traffic: the
 * worker token (scope 'ai', bound to the audit) is defence in depth, not a replacement for network isolation.
 * No SessionGuard (no user) and @SkipCsrf (no cookie). AiWorkerEnabledGuard makes every route return 409 ai_disabled
 * while FEATURE_AI_ENABLED is off, even with a valid token.
 *
 * The model is called from the API (where the gateway, policy and budgets live), never from the worker. The worker
 * only paces the work: plan, triage in small batches, correlate, narrate.
 */
@Controller('internal/ai')
@SkipCsrf()
@UseGuards(WorkerTokenGuard, AiWorkerEnabledGuard)
@WorkerScope('ai')
@UseInterceptors(NoStoreInterceptor)
export class AiInternalController {
  constructor(private readonly svc: AiTriageService) {}

  @Post('audits/:auditId/plan')
  @HttpCode(200)
  plan(@Req() req: WorkerRequest, @Param('auditId', new ParseUUIDPipe()) auditId: string): Promise<AiTriagePlanResponse> {
    const w = aiWorker(req, auditId);
    return this.svc.plan(w.orgId, auditId);
  }

  @Post('audits/:auditId/triage')
  @HttpCode(200)
  triage(
    @Req() req: WorkerRequest,
    @Param('auditId', new ParseUUIDPipe()) auditId: string,
    @Body() body: unknown,
  ): Promise<AiBatchResultResponse> {
    const w = aiWorker(req, auditId);
    const parsed = parse(AiTriageBatchRequestSchema, body);
    return this.svc.triageBatch(w.orgId, auditId, parsed.findingIds);
  }

  @Post('audits/:auditId/correlate')
  @HttpCode(200)
  correlate(@Req() req: WorkerRequest, @Param('auditId', new ParseUUIDPipe()) auditId: string): Promise<AiBatchResultResponse> {
    const w = aiWorker(req, auditId);
    return this.svc.correlate(w.orgId, auditId);
  }

  @Post('audits/:auditId/narrative')
  @HttpCode(200)
  narrative(@Req() req: WorkerRequest, @Param('auditId', new ParseUUIDPipe()) auditId: string): Promise<AiBatchResultResponse> {
    const w = aiWorker(req, auditId);
    return this.svc.narrate(w.orgId, auditId);
  }

  @Post('audits/:auditId/state')
  @HttpCode(200)
  async state(
    @Req() req: WorkerRequest,
    @Param('auditId', new ParseUUIDPipe()) auditId: string,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const w = aiWorker(req, auditId);
    await this.svc.recordWorkerState(w.orgId, auditId, parse(AiRunStateRequestSchema, body));
    return { ok: true };
  }
}
