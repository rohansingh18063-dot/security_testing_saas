import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import type { AuditLogListResponse, MembersResponse, OrgPolicyDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { AuditLogService, parseAuditLogQuery } from './audit-log.service';
import { OrgPolicyService } from './org-policy.service';
import { SourceDeletionService } from './source-deletion.service';
import type { DeleteSourceResponse } from './source-deletion.service';

/**
 * Org settings (policy, members, audit log) and "Delete source now". All routes need a session; SessionGuard enforces
 * @RequirePermission ('policy.manage' on the two write routes, 'members.read' otherwise). The global CsrfGuard covers PUT/POST.
 * Route order: 'audit-log/export.csv' is declared before any parameterised audit-log route (there is none today).
 */
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('members.read')
export class OrgSettingsController {
  constructor(
    private readonly policy: OrgPolicyService,
    private readonly auditLog: AuditLogService,
    private readonly deletion: SourceDeletionService,
  ) {}

  @Get('org/policy')
  getPolicy(@CurrentUser() user: AuthUser): Promise<OrgPolicyDto> {
    return this.policy.getPolicy(user);
  }

  @Put('org/policy')
  @RequirePermission('policy.manage')
  updatePolicy(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<OrgPolicyDto> {
    return this.policy.updatePolicy(user, body);
  }

  @Get('org/members')
  members(@CurrentUser() user: AuthUser): Promise<MembersResponse> {
    return this.policy.listMembers(user);
  }

  // Readable by any member of the org (transparency); it never returns metadata, IPs or user agents.
  @Get('audit-log')
  list(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<AuditLogListResponse> {
    return this.auditLog.list(user, parseAuditLogQuery(query));
  }

  @Get('audit-log/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit-log.csv"')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  exportCsv(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<string> {
    return this.auditLog.exportCsv(user, parseAuditLogQuery(query));
  }

  @Post('projects/:id/delete-source')
  @RequirePermission('policy.manage')
  @HttpCode(202)
  deleteSource(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ): Promise<DeleteSourceResponse> {
    return this.deletion.requestDeletion(user, id, body);
  }
}
