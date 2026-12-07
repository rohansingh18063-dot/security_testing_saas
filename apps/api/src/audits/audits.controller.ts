import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AuditCreateRequestSchema,
  AuditPlanRequestSchema,
  type AuditCreateRequest,
  type AuditDto,
  type AuditListResponse,
  type AuditPlan,
  type AuditPlanRequest,
  type DetectionResponse,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AuditsService } from './audits.service';

const planPipe = new ZodValidationPipe(AuditPlanRequestSchema);
const createPipe = new ZodValidationPipe(AuditCreateRequestSchema);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Under the global /v1 prefix. The SSE route lives in the events module (not here).
// The global CsrfGuard covers the POST routes; SessionGuard supplies the tenant.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('audits.read')
export class AuditsController {
  constructor(private readonly audits: AuditsService) {}

  @Post('audits/plan')
  @RequirePermission('audits.run')
  @HttpCode(200)
  plan(@CurrentUser() user: AuthUser, @Body(planPipe) body: AuditPlanRequest): Promise<AuditPlan> {
    return this.audits.plan(user, body);
  }

  @Post('audits')
  @RequirePermission('audits.run')
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body(createPipe) body: AuditCreateRequest): Promise<AuditDto> {
    return this.audits.create(user, body);
  }

  @Get('audits')
  list(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<AuditListResponse> {
    if (projectId !== undefined && !UUID_RE.test(projectId)) {
      throw new BadRequestException('projectId must be a UUID');
    }
    return this.audits.list(user, projectId);
  }

  @Get('audits/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<AuditDto> {
    return this.audits.get(user, id);
  }

  @Post('audits/:id/cancel')
  @RequirePermission('audits.run')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<AuditDto> {
    return this.audits.cancel(user, id);
  }

  @Get('projects/:id/detection')
  detection(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<DetectionResponse> {
    return this.audits.detection(user, id);
  }
}
