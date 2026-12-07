import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  CreateEvidenceRequestSchema,
  PostIncidentRequestSchema,
  PostIncidentUpdateRequestSchema,
} from '@audit/shared';
import type {
  ComplianceEvidenceDto,
  CreateEvidenceRequest,
  GapAssessment,
  PostIncidentRequest,
  PostIncidentUpdateRequest,
} from '@audit/shared';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { ComplianceService } from './compliance.service';
import { StatusService } from './status.service';
import { StaffRoles, StaffTokenGuard, staffOf } from './staff-token.guard';
import type { StaffRequest } from './staff-token.guard';

const evidencePipe = new ZodValidationPipe(CreateEvidenceRequestSchema);
const incidentPipe = new ZodValidationPipe(PostIncidentRequestSchema);
const incidentUpdatePipe = new ZodValidationPipe(PostIncidentUpdateRequestSchema);

/**
 * STAFF routes for status posting and readiness evidence. Not customer routes: no session, no cookie, so
 * @SkipCsrf; authentication is the x-staff-token (StaffTokenGuard) with a per-route role. Block /v1/staff/* at the
 * reverse proxy for public traffic.
 */
@Controller('staff')
@SkipCsrf()
@UseGuards(StaffTokenGuard)
export class StaffController {
  constructor(
    private readonly status: StatusService,
    private readonly compliance: ComplianceService,
  ) {}

  /* ---- status page (role: status) ---- */
  @Post('status/incidents')
  @StaffRoles('status')
  @HttpCode(201)
  postIncident(@Req() req: StaffRequest, @Body(incidentPipe) body: PostIncidentRequest): Promise<{ id: string }> {
    return this.status.postIncident(staffOf(req).id, body);
  }

  @Post('status/incidents/:id/updates')
  @StaffRoles('status')
  @HttpCode(204)
  async postIncidentUpdate(
    @Req() req: StaffRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(incidentUpdatePipe) body: PostIncidentUpdateRequest,
  ): Promise<void> {
    await this.status.postUpdate(staffOf(req).id, id, body);
  }

  /* ---- SOC 2 readiness (role: compliance) ---- */
  @Get('compliance/catalogue')
  @StaffRoles('compliance')
  catalogue() {
    return this.compliance.catalogue();
  }

  @Post('compliance/evidence')
  @StaffRoles('compliance')
  @HttpCode(201)
  addEvidence(@Req() req: StaffRequest, @Body(evidencePipe) body: CreateEvidenceRequest): Promise<ComplianceEvidenceDto> {
    return this.compliance.addEvidence(staffOf(req).id, body);
  }

  @Get('compliance/evidence')
  @StaffRoles('compliance')
  @Header('Cache-Control', 'no-store')
  async listEvidence(@Query('controlId') controlId?: string): Promise<{ evidence: ComplianceEvidenceDto[] }> {
    return { evidence: await this.compliance.listEvidence(typeof controlId === 'string' ? controlId : undefined) };
  }

  /** Generates the gap assessment now (not stored). */
  @Get('compliance/assessment')
  @StaffRoles('compliance')
  @Header('Cache-Control', 'no-store')
  assess(): Promise<GapAssessment> {
    return this.compliance.assess();
  }

  /** Generates and stores a dated copy (append-only). */
  @Post('compliance/assessments')
  @StaffRoles('compliance')
  @HttpCode(201)
  save(@Req() req: StaffRequest) {
    return this.compliance.saveAssessment(staffOf(req).id);
  }

  @Get('compliance/assessments')
  @StaffRoles('compliance')
  @Header('Cache-Control', 'no-store')
  async list() {
    return { assessments: await this.compliance.listAssessments() };
  }
}
