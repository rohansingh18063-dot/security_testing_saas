import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  BaselineRequestSchema,
  SuppressionCreateRequestSchema,
  type BaselineRequest,
  type BaselinePreviewResponse,
  type BaselineResponse,
  type SuppressionCreateRequest,
  type SuppressionDto,
  type SuppressionListResponse,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { BaselineService } from './baseline.service';
import { SuppressionsService } from './suppressions.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Under the global /v1 prefix. Session required; both roles (owner, member) may use these routes. The global
// CsrfGuard covers POST and DELETE. Paths 'suppressions' and 'findings-baseline' are static and do not overlap
// with 'findings/:id' (a different first segment).
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class SuppressionsController {
  constructor(
    private readonly suppressions: SuppressionsService,
    private readonly baseline: BaselineService,
  ) {}

  @Get('suppressions')
  list(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<SuppressionListResponse> {
    if (projectId !== undefined && !UUID_RE.test(projectId)) throw new BadRequestException('projectId must be a UUID');
    return this.suppressions.list(user, projectId);
  }

  @Post('suppressions')
  @RequirePermission('findings.triage')
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SuppressionCreateRequestSchema)) body: SuppressionCreateRequest,
  ): Promise<SuppressionDto> {
    return this.suppressions.create(user, body);
  }

  /** Does NOT remove the row: ends the suppression now (expires_at = now). Returns the updated suppression. */
  @Delete('suppressions/:id')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  expire(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<SuppressionDto> {
    return this.suppressions.expire(user, id);
  }

  /** The visible list a baseline would apply to (read-only). */
  @Get('findings-baseline')
  preview(@CurrentUser() user: AuthUser, @Query('auditId') auditId?: string): Promise<BaselinePreviewResponse> {
    if (auditId === undefined || !UUID_RE.test(auditId)) throw new BadRequestException('auditId must be a UUID');
    return this.baseline.preview(user, auditId);
  }

  @Post('findings-baseline')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  apply(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(BaselineRequestSchema)) body: BaselineRequest,
  ): Promise<BaselineResponse> {
    return this.baseline.apply(user, body);
  }
}
