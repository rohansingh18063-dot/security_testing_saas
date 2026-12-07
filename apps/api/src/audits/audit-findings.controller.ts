import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import type { FindingsListResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { AuditFindingsService } from './audit-findings.service';

// Module ids are short codes such as '06'.
const MODULE_ID_RE = /^[A-Za-z0-9_-]{1,16}$/;

// Registered by SecurityModule (not AuditsModule) so the audits module stays untouched.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class AuditFindingsController {
  constructor(private readonly findings: AuditFindingsService) {}

  @Get('audits/:id/findings')
  list(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('moduleId') moduleId?: string,
  ): Promise<FindingsListResponse> {
    if (moduleId !== undefined && !MODULE_ID_RE.test(moduleId)) {
      throw new BadRequestException('moduleId is invalid');
    }
    return this.findings.list(user, id, moduleId);
  }
}
