import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { SecuritySecretsResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { SecurityService } from './security.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Under the global /v1 prefix. Read-only, so the global CsrfGuard does not apply.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class SecurityController {
  constructor(private readonly security: SecurityService) {}

  @Get('security/secrets')
  secrets(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<SecuritySecretsResponse> {
    if (projectId !== undefined && !UUID_RE.test(projectId)) {
      throw new BadRequestException('projectId must be a UUID');
    }
    return this.security.secrets(user, projectId);
  }
}
