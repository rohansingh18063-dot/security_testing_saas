import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { STANDARD_KEYS, isStandardKey, type StandardsViewResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { StandardsService } from './standards.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Under the global /v1 prefix, read-only. 'security/standards' is a static path next to the other 'security/*'
// routes, so there is no overlap.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class StandardsController {
  constructor(private readonly standards: StandardsService) {}

  @Get('security/standards')
  get(
    @CurrentUser() user: AuthUser,
    @Query('standard') standard?: string,
    @Query('projectId') projectId?: string,
  ): Promise<StandardsViewResponse> {
    if (standard === undefined || !isStandardKey(standard)) {
      throw new BadRequestException(`standard must be one of: ${STANDARD_KEYS.join(', ')}`);
    }
    if (projectId !== undefined && projectId !== '' && !UUID_RE.test(projectId)) {
      throw new BadRequestException('projectId must be a UUID');
    }
    return this.standards.view(user, standard, projectId === '' ? undefined : projectId);
  }
}
