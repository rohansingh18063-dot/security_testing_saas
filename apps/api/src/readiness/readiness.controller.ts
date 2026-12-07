import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { OrgPolicyCreateRequestSchema, type OrgPolicyCreateRequest, type ReadinessDto, type ReadinessPolicyDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { ReadinessService } from './readiness.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Under the global /v1 prefix. Session required; global CsrfGuard covers POST. Static paths only.
@Controller('readiness')
@UseGuards(SessionGuard)
export class ReadinessController {
  constructor(private readonly readiness: ReadinessService) {}

  @Get()
  @RequirePermission('reports.read')
  verdict(@CurrentUser() user: AuthUser, @Query('auditId') auditId?: string): Promise<ReadinessDto> {
    if (auditId === undefined || !UUID_RE.test(auditId)) throw new BadRequestException('auditId must be a UUID');
    return this.readiness.getVerdict(user, auditId);
  }

  @Get('policy')
  @RequirePermission('reports.read')
  policy(@CurrentUser() user: AuthUser): Promise<ReadinessPolicyDto> {
    return this.readiness.getPolicy(user);
  }

  /** Adds a new org policy version (stricter only). Owner-only enforcement: see integration note (role check open question). */
  @Post('policy')
  @RequirePermission('projects.write')
  @HttpCode(200)
  createPolicy(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(OrgPolicyCreateRequestSchema)) body: OrgPolicyCreateRequest,
  ): Promise<ReadinessPolicyDto> {
    return this.readiness.createPolicy(user, body);
  }
}
