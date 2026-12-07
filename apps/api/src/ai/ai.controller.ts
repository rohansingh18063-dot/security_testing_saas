import { BadRequestException, Body, Controller, Get, UseInterceptors, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { NoStoreInterceptor } from './no-store.interceptor';
import {
  AiExplainRequestSchema,
  AiFeedbackRequestSchema,
  AiFeedbackValueRequestSchema,
  type AiAnnotationDto,
  type AiFeedbackRequest,
  type AiFeedbackValueRequest,
  type AuditAiStatusResponse,
  type AuditNarrativeResponse,
  type FindingAiResponse,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AiEnabledGuard } from './ai-enabled.guard';
import { AiReadService } from './ai-read.service';
import { AiTriageService } from './ai-triage.service';

/**
 * Public AI routes (session + CSRF like the other /v1 controllers; main.ts sets the 'v1' prefix).
 *
 * Route order: these paths have more segments than FindingsController's 'findings/:id' and differ from
 * 'findings/:id/actions/:action', so they cannot shadow or be shadowed. No literal route here needs to precede a
 * param route. Responses are no-store because they describe a tenant's findings.
 *
 * Read routes work while FEATURE_AI_ENABLED is off (stored notes stay visible and the reply says why the rest is
 * empty). Only the explain route starts model work, so only it carries AiEnabledGuard.
 */
@Controller()
@UseGuards(SessionGuard)
@UseInterceptors(NoStoreInterceptor)
export class AiController {
  constructor(
    private readonly read: AiReadService,
    private readonly triage: AiTriageService,
  ) {}

  @Get('findings/:id/ai')
  @RequirePermission('findings.read')
  forFinding(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<FindingAiResponse> {
    return this.read.forFinding(user, id);
  }

  /** On-demand L1 explanation. Budgeted (gateway) and rate limited per user. Takes no user text. */
  @Post('findings/:id/ai/explain')
  @RequirePermission('findings.triage')
  @UseGuards(AiEnabledGuard)
  @HttpCode(200)
  explain(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(AiExplainRequestSchema)) _body: unknown,
  ): Promise<AiAnnotationDto> {
    return this.triage.explainOnDemand(user, id);
  }

  @Get('audits/:id/ai/narrative')
  @RequirePermission('audits.read')
  narrative(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<AuditNarrativeResponse> {
    return this.read.narrative(user, id);
  }

  @Get('audits/:id/ai/status')
  @RequirePermission('audits.read')
  status(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<AuditAiStatusResponse> {
    return this.read.status(user, id);
  }

  /** Thumbs up/down with a reason, stored for the false-positive metric. Never changes the finding. */
  @Post('ai/annotations/:id/feedback')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  feedback(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(AiFeedbackRequestSchema)) body: AiFeedbackRequest,
  ): Promise<{ ok: true }> {
    if (!body) throw new BadRequestException('Invalid request');
    return this.read.feedback(user, id, body);
  }

  /** Alias for the web app (3e): { value: 'helpful' | 'not_helpful' }. Same table, same rules, no free text. */
  @Post('findings/:id/ai/:annotationId/feedback')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  feedbackForFinding(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('annotationId', new ParseUUIDPipe()) annotationId: string,
    @Body(new ZodValidationPipe(AiFeedbackValueRequestSchema)) body: AiFeedbackValueRequest,
  ): Promise<{ ok: true }> {
    const mapped: AiFeedbackRequest =
      body.value === 'helpful' ? { rating: 'up' } : { rating: 'down', reason: 'not_helpful' };
    return this.read.feedback(user, annotationId, mapped, id);
  }
}
