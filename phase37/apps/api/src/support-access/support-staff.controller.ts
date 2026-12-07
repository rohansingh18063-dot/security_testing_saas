import { Body, Controller, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { StaffReadAuditLogRequestSchema } from '@audit/shared';
import type { StaffReadAuditLogRequest } from '@audit/shared';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { StaffRoles, StaffTokenGuard, staffOf } from '../compliance/staff-token.guard';
import type { StaffRequest } from '../compliance/staff-token.guard';
import { SupportAccessService } from './support-access.service';
import type { StaffAuditLogEntry } from './support-access.service';

const auditLogPipe = new ZodValidationPipe(StaffReadAuditLogRequestSchema);

/**
 * STAFF route (x-staff-token, role 'support'; no session, no CSRF). Block /v1/staff/* at the reverse proxy.
 * Staff identify the customer by org id; the DB decides whether a grant exists. POST (not GET) because every
 * call is a logged action, not a cacheable read.
 */
@Controller('staff/support-access')
@SkipCsrf()
@UseGuards(StaffTokenGuard)
export class SupportStaffController {
  constructor(private readonly svc: SupportAccessService) {}

  @Post('audit-log')
  @StaffRoles('support')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async auditLog(
    @Req() req: StaffRequest,
    @Body(auditLogPipe) body: StaffReadAuditLogRequest,
  ): Promise<{ entries: StaffAuditLogEntry[] }> {
    return { entries: await this.svc.readAuditLog(staffOf(req).id, body.orgId, body.limit) };
  }
}
