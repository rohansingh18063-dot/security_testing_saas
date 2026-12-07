import { Controller, Get, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import type { CoverageResponse, OverviewResponse, ProjectOverviewDto, ScoreSummaryDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { OverviewService } from './overview.service';

// Under the global /v1 prefix. Read-only, so the global CsrfGuard does not apply.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('projects.read')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get('overview')
  get(@CurrentUser() user: AuthUser): Promise<OverviewResponse> {
    return this.overview.overview(user);
  }

  @Get('audits/:id/coverage')
  @RequirePermission('audits.read')
  coverage(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<CoverageResponse> {
    return this.overview.coverage(user, id);
  }

  @Get('audits/:id/scores')
  @RequirePermission('audits.read')
  scores(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ScoreSummaryDto> {
    return this.overview.scores(user, id);
  }

  @Get('projects/:id/overview')
  project(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ProjectOverviewDto> {
    return this.overview.projectOverview(user, id);
  }
}
