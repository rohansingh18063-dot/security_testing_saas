import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import {
  EvidenceCreateRequestSchema,
  HypothesisReviewRequestSchema,
  MAX_BUSINESS_RULES_CHARS,
  type AdvisoryOverviewDto,
  type EvidenceCreateRequest,
  type EvidenceItemDto,
  type HypothesisDto,
  type HypothesisReviewRequest,
} from '@audit/shared';
import { z } from 'zod';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AdvisoryService } from './advisory.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BusinessRulesSchema = z
  .object({ projectId: z.string().uuid(), rulesText: z.string().min(1).max(MAX_BUSINESS_RULES_CHARS) })
  .strict();
type BusinessRulesBody = z.infer<typeof BusinessRulesSchema>;

// Under the global /v1 prefix. Session required; owner and member may use these routes. Global CsrfGuard covers POST.
// Static first segment 'advisory' does not collide with any parameterised route (route-order note in the
// integration file: no ':id' route may sit above it).
@Controller('advisory')
@UseGuards(SessionGuard)
export class AdvisoryController {
  constructor(private readonly advisory: AdvisoryService) {}

  @Get('overview')
  @RequirePermission('findings.read')
  overview(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<AdvisoryOverviewDto> {
    if (projectId === undefined || !UUID_RE.test(projectId)) throw new BadRequestException('projectId must be a UUID');
    return this.advisory.overview(user, projectId);
  }

  @Post('evidence')
  @RequirePermission('findings.triage')
  addEvidence(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(EvidenceCreateRequestSchema)) body: EvidenceCreateRequest,
  ): Promise<EvidenceItemDto> {
    return this.advisory.createEvidence(user, body);
  }

  /** Withdraws evidence; the row stays but stops counting. */
  @Post('evidence/:id/withdraw')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  withdraw(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<EvidenceItemDto> {
    return this.advisory.revokeEvidence(user, id);
  }

  @Post('business-rules')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  saveRules(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(BusinessRulesSchema)) body: BusinessRulesBody,
  ): Promise<{ version: number }> {
    return this.advisory.saveBusinessRules(user, body.projectId, body.rulesText);
  }

  @Post('hypotheses/:id/review')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  review(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(HypothesisReviewRequestSchema)) body: HypothesisReviewRequest,
  ): Promise<HypothesisDto> {
    return this.advisory.reviewHypothesis(user, id, body);
  }
}
