import { Body, Controller, Get, Header, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { CreateOrgEvidenceRequestSchema } from '@audit/shared';
import type { CreateOrgEvidenceRequest, OrgControlState, OrgEvidenceDto, OrgReadinessSummary } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { CustomerComplianceService } from './customer-compliance.service';

const evidencePipe = new ZodValidationPipe(CreateOrgEvidenceRequestSchema);

/**
 * CUSTOMER routes (browser session + global CSRF guard), /v1/compliance/*. Owner-only through the permission
 * 'compliance.manage' (ownerOnly in the catalogue, so a custom role can never hold it). Members get 403 on every route.
 * Not the staff routes (/v1/staff/compliance, x-staff-token): those are operator-wide and never reachable from here.
 * Every response is about the caller's own organisation only (tenant context, RLS).
 */
@Controller('compliance')
@UseGuards(SessionGuard)
@RequirePermission('compliance.manage')
export class CustomerComplianceController {
  constructor(private readonly svc: CustomerComplianceService) {}

  @Get('controls')
  @Header('Cache-Control', 'no-store')
  controls(@CurrentUser() user: AuthUser): Promise<{ version: string; controls: OrgControlState[] }> {
    return this.svc.controls(user);
  }

  @Get('evidence')
  @Header('Cache-Control', 'no-store')
  async evidence(@CurrentUser() user: AuthUser, @Query('controlId') controlId?: string): Promise<{ evidence: OrgEvidenceDto[] }> {
    return { evidence: await this.svc.listEvidence(user, controlId) };
  }

  @Post('evidence')
  @HttpCode(201)
  addEvidence(@CurrentUser() user: AuthUser, @Body(evidencePipe) body: CreateOrgEvidenceRequest): Promise<OrgEvidenceDto> {
    return this.svc.addEvidence(user, body);
  }

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(@CurrentUser() user: AuthUser): Promise<OrgReadinessSummary> {
    return this.svc.summary(user);
  }

  @Get('report.json')
  @Header('Content-Type', 'application/json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="compliance-readiness.json"')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  reportJson(@CurrentUser() user: AuthUser): Promise<string> {
    return this.svc.reportJson(user);
  }

  @Get('report.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="compliance-readiness.csv"')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  reportCsv(@CurrentUser() user: AuthUser): Promise<string> {
    return this.svc.reportCsv(user);
  }
}
