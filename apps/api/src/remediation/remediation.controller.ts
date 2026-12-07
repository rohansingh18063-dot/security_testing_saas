import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApprovePatchRequestSchema,
  ProposeAiPatchRequestSchema,
  ProposeTemplatePatchRequestSchema,
  RejectPatchRequestSchema,
  RollbackPatchRequestSchema,
  type ApprovePatchRequest,
  type FixTemplateSummary,
  type PatchDto,
  type PatchEfficacyResponse,
  type PatchEventsResponse,
  type PatchListResponse,
  type ProposeAiPatchRequest,
  type ProposeTemplatePatchRequest,
  type RejectPatchRequest,
  type RemediationStatusDto,
  type RollbackPatchRequest,
  type VerifyRequestedResponse,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AiEnabledGuard } from '../llm/ai-enabled.guard';
import { RemediationService } from './remediation.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const optUuid = (name: string, v?: string): string | undefined => {
  if (v !== undefined && !UUID_RE.test(v)) throw new BadRequestException(`${name} must be a UUID`);
  return v;
};

/**
 * Public routes under the global /v1 prefix. Session required; the global CsrfGuard covers every POST.
 * Owner/admin checks are in the service (and again in the 0024 triggers). All routes are tenant-scoped via withTenant.
 * Route order: every GET has a distinct first/second segment; the static POSTs 'patches/template' and 'patches/ai'
 * have two segments and cannot collide with 'patches/:id/<action>' (three segments).
 */
@Controller('remediation')
@UseGuards(SessionGuard)
export class RemediationController {
  constructor(private readonly svc: RemediationService) {}

  @Get('status')
  @RequirePermission('remediation.read')
  status(): RemediationStatusDto {
    return this.svc.status();
  }

  @Get('findings/:findingId/templates')
  @RequirePermission('remediation.read')
  templates(@CurrentUser() user: AuthUser, @Param('findingId', new ParseUUIDPipe()) findingId: string): Promise<FixTemplateSummary[]> {
    return this.svc.templatesFor(user, findingId);
  }

  @Get('efficacy')
  @RequirePermission('remediation.read')
  efficacy(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<PatchEfficacyResponse> {
    return this.svc.efficacy(user, optUuid('projectId', projectId));
  }

  // Declared before 'patches/:id' so the literal word 'bundle' is never parsed as an id.
  @Get('bundle')
  @RequirePermission('remediation.read')
  @Header('Content-Type', 'application/zip')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  async bundle(@CurrentUser() user: AuthUser, @Query('ids') ids: string | undefined, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const list = (ids ?? '').split(',').filter(Boolean);
    if (list.some((i) => !UUID_RE.test(i))) throw new BadRequestException('ids must be a comma-separated list of UUIDs');
    const { zip, fileName } = await this.svc.bundle(user, list);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`); // fileName is generated: [a-z0-9-.] only
    return new StreamableFile(zip); // a bare Buffer would be JSON-encoded by the Express adapter
  }

  @Get('patches')
  @RequirePermission('remediation.read')
  async list(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string, @Query('findingId') findingId?: string): Promise<PatchListResponse> {
    return { patches: await this.svc.list(user, { projectId: optUuid('projectId', projectId), findingId: optUuid('findingId', findingId) }) };
  }

  @Get('patches/:id')
  @RequirePermission('remediation.read')
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PatchDto> {
    return this.svc.get(user, id);
  }

  @Get('patches/:id/events')
  @RequirePermission('remediation.read')
  async events(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PatchEventsResponse> {
    return { events: await this.svc.events(user, id) };
  }

  @Post('patches/template')
  @RequirePermission('findings.triage')
  propose(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ProposeTemplatePatchRequestSchema)) body: ProposeTemplatePatchRequest): Promise<PatchDto> {
    return this.svc.proposeFromTemplate(user, body);
  }

  /** 503 { code: 'ai_disabled' } from the route guard unless FEATURE_AI_ENABLED=true (the service keeps its own 403 check as defence in depth). */
  @Post('patches/ai')
  @RequirePermission('findings.triage')
  @UseGuards(AiEnabledGuard)
  proposeAi(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ProposeAiPatchRequestSchema)) body: ProposeAiPatchRequest): Promise<PatchDto> {
    return this.svc.proposeFromAi(user, body);
  }

  @Post('patches/:id/approve')
  @RequirePermission('remediation.approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodValidationPipe(ApprovePatchRequestSchema)) body: ApprovePatchRequest): Promise<PatchDto> {
    return this.svc.approve(user, id, body);
  }

  @Post('patches/:id/reject')
  @RequirePermission('remediation.approve')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodValidationPipe(RejectPatchRequestSchema)) body: RejectPatchRequest): Promise<PatchDto> {
    return this.svc.reject(user, id, body);
  }

  /** "I applied this patch" (file delivery). 409 unless the patch is approved; the database refuses it too. */
  @Post('patches/:id/apply')
  @RequirePermission('remediation.apply')
  @HttpCode(200)
  apply(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PatchDto> {
    return this.svc.markApplied(user, id);
  }

  @Post('patches/:id/verify')
  @RequirePermission('remediation.apply')
  @HttpCode(202)
  verify(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<VerifyRequestedResponse> {
    return this.svc.requestVerification(user, id);
  }

  @Post('patches/:id/rollback')
  @RequirePermission('remediation.apply')
  @HttpCode(200)
  rollback(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodValidationPipe(RollbackPatchRequestSchema)) body: RollbackPatchRequest): Promise<PatchDto> {
    return this.svc.rollback(user, id, body);
  }
}
