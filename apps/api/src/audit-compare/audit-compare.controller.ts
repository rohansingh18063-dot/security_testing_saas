import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuditCompareQuerySchema, type AuditCompareResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { AuditCompareService } from './audit-compare.service';

// Under the global /v1 prefix. Read-only GET, so the global CsrfGuard does not apply.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('audits.read')
export class AuditCompareController {
  constructor(private readonly compare: AuditCompareService) {}

  @Get('audit-compare')
  get(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<AuditCompareResponse> {
    const parsed = AuditCompareQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; '),
      );
    }
    return this.compare.compare(user, parsed.data.base, parsed.data.head);
  }
}
