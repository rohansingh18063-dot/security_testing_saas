import { BadRequestException, Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { SetAuditTargetRequestSchema, type LiveResultsResponse } from '@audit/shared';
import { CurrentUser, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { LiveResultsService } from './live-results.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Public (session) routes under the global /v1 prefix. GET is read-only (no CSRF); PUT goes through the global
 * CsrfGuard like every other state change. Both are tenant-scoped by RLS through DbService.withTenant.
 * Listing results never requires the feature flag: with the flag off the answer is an empty list plus
 * featureEnabled:false so the page can say so plainly.
 */
@Controller('live-results')
@UseGuards(SessionGuard)
export class LiveResultsController {
  constructor(private readonly svc: LiveResultsService) {}

  @Get('audits/:auditId')
  @Header('Cache-Control', 'no-store')
  results(@CurrentUser() user: AuthUser, @Param('auditId') auditId: string): Promise<LiveResultsResponse> {
    this.checkUuid(auditId);
    return this.svc.resultsForAudit(user.orgId, user.userId, auditId);
  }

  /** Choose the live target of an audit. Owners/admins only. */
  @Put('audits/:auditId/target')
  setTarget(@CurrentUser() user: AuthUser, @Param('auditId') auditId: string, @Body() body: unknown) {
    this.checkUuid(auditId);
    // TODO(integrator): apply the project's role guard (owner/admin) here, same as the 5a target controller.
    const p = SetAuditTargetRequestSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException('targetId must be a UUID');
    return this.svc.setAuditTarget(user.orgId, user.userId, auditId, p.data.targetId);
  }

  private checkUuid(v: string): void {
    if (!UUID_RE.test(v)) throw new BadRequestException('Invalid audit id');
  }
}
