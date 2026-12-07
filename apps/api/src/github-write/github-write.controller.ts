import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { CreatePullRequestRequestSchema, WriteInstallationRefSchema, WriteOptInRequestSchema } from '@audit/shared';
import type {
  CreatePullRequestRequest,
  GithubWriteStatusDto,
  RemediationPrDto,
  WriteInstallationRef,
  WriteOptInRequest,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { GithubConfiguredGuard } from '../github/github-configured.guard';
import { GithubWriteDeliveryService } from './github-write-delivery.service';
import { GithubWriteOptInService } from './github-write-optin.service';
import { RemediationWriteEnabledGuard } from './write-guards';

const optInPipe = new ZodValidationPipe(WriteOptInRequestSchema);
const installationPipe = new ZodValidationPipe(WriteInstallationRefSchema);
const createPrPipe = new ZodValidationPipe(CreatePullRequestRequestSchema);
const installationQueryPipe = new ZodValidationPipe(z.string().uuid());

/**
 * Session-authenticated write-scope endpoints (browser). Under the global /v1 prefix; the global CsrfGuard covers every
 * POST. NOT internal endpoints: nothing here accepts a worker token, and no route here can be reached by the GitHub
 * webhook (PR events arrive through the live webhook route, see GithubWriteWebhookService).
 *
 * Every mutating route re-checks FEATURE_REMEDIATION_WRITE_ENABLED inside its service, so a route that is reachable while
 * the flag is off still refuses (503 feature_disabled). Route-order note: paths are static prefixes `github/write/*` and
 * `remediation/...`; the live GithubController declares `github/installations/...`, `github/repos/...` etc. and
 * 4b's remediation controller (if it has `remediation/patches/:id`) has a shorter pattern, so there is no overlap.
 */
@Controller()
@UseGuards(GithubConfiguredGuard, SessionGuard)
export class GithubWriteController {
  constructor(
    private readonly optin: GithubWriteOptInService,
    private readonly delivery: GithubWriteDeliveryService,
  ) {}

  @Get('github/write/status')
  @RequirePermission('remediation.read')
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() user: AuthUser, @Query('installationId', installationQueryPipe) installationId: string): Promise<GithubWriteStatusDto> {
    return this.optin.status(user, installationId);
  }

  @Post('github/write/optin')
  @RequirePermission('github_write.manage')
  @UseGuards(RemediationWriteEnabledGuard)
  @HttpCode(200)
  requestOptIn(@CurrentUser() user: AuthUser, @Body(optInPipe) body: WriteOptInRequest): Promise<GithubWriteStatusDto> {
    return this.optin.request(user, body);
  }

  @Post('github/write/optin/confirm')
  @RequirePermission('github_write.manage')
  @UseGuards(RemediationWriteEnabledGuard)
  @HttpCode(200)
  confirmOptIn(@CurrentUser() user: AuthUser, @Body(installationPipe) body: WriteInstallationRef): Promise<GithubWriteStatusDto> {
    return this.optin.confirm(user, body.installationId);
  }

  @Post('github/write/optin/revoke')
  @RequirePermission('github_write.manage')
  @HttpCode(200)
  revokeOptIn(@CurrentUser() user: AuthUser, @Body(installationPipe) body: WriteInstallationRef): Promise<GithubWriteStatusDto> {
    return this.optin.revoke(user, body.installationId);
  }

  @Post('remediation/patches/:patchId/pull-request')
  @RequirePermission('remediation.apply')
  @UseGuards(RemediationWriteEnabledGuard)
  @HttpCode(200)
  createPullRequest(
    @CurrentUser() user: AuthUser,
    @Param('patchId') patchId: string,
    @Body(createPrPipe) body: CreatePullRequestRequest,
  ): Promise<RemediationPrDto> {
    return this.delivery.deliver(user, patchId, body);
  }

  @Get('remediation/patches/:patchId/pull-request')
  @RequirePermission('remediation.read')
  @Header('Cache-Control', 'no-store')
  getPullRequest(@CurrentUser() user: AuthUser, @Param('patchId') patchId: string): Promise<RemediationPrDto> {
    return this.delivery.getByPatch(user, patchId);
  }

  @Get('remediation/projects/:projectId/pull-requests')
  @RequirePermission('remediation.read')
  @Header('Cache-Control', 'no-store')
  listPullRequests(@CurrentUser() user: AuthUser, @Param('projectId') projectId: string): Promise<{ pullRequests: RemediationPrDto[] }> {
    return this.delivery.listForProject(user, projectId);
  }
}
