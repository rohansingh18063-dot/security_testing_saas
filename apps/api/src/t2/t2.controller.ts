import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import type { T2ModuleScopeResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { T2ScopeService } from './t2-scope.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULE_RE = /^[0-9]{2}$/;

/**
 * Read-only scope and checks for the T2 modules (02, 11, 19, 20, 12). Under the global /v1 prefix; GET only, so the
 * global CsrfGuard does not apply. Route `security/t2/:moduleId` has two fixed segments after /security, so it cannot
 * collide with `security/:something` style routes (none exist: the other security pages are fixed single segments).
 * No internal (worker) endpoint is added: T2 findings and the module result summary travel over the existing
 * findings ingest and module-result endpoints with the existing 'audit' worker-token scope.
 */
@Controller()
@UseGuards(SessionGuard)
export class T2Controller {
  constructor(private readonly scope: T2ScopeService) {}

  @Get('security/t2/:moduleId')
  @RequirePermission('findings.read')
  forModule(
    @CurrentUser() user: AuthUser,
    @Param('moduleId') moduleId: string,
    @Query('projectId') projectId?: string,
  ): Promise<T2ModuleScopeResponse> {
    if (!MODULE_RE.test(moduleId)) throw new BadRequestException('moduleId must be a two-digit module id');
    if (projectId !== undefined && !UUID_RE.test(projectId)) throw new BadRequestException('projectId must be a UUID');
    return this.scope.forModule(moduleId, user, projectId);
  }
}
