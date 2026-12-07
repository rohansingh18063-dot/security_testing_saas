import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { SecurityModuleResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { SecurityModulesService } from './security-modules.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkProjectId(projectId?: string): void {
  if (projectId !== undefined && !UUID_RE.test(projectId)) {
    throw new BadRequestException('projectId must be a UUID');
  }
}

// Under the global /v1 prefix. Read-only, so the global CsrfGuard does not apply.
@Controller()
@UseGuards(SessionGuard)
export class SecurityModulesController {
  constructor(private readonly modules: SecurityModulesService) {}

  @Get('security/appsec')
  @RequirePermission('findings.read')
  appsec(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<SecurityModuleResponse> {
    checkProjectId(projectId);
    return this.modules.appsec(user, projectId);
  }

  @Get('security/infrastructure')
  @RequirePermission('findings.read')
  infrastructure(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<SecurityModuleResponse> {
    checkProjectId(projectId);
    return this.modules.infrastructure(user, projectId);
  }
}
