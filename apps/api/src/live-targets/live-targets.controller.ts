import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import {
  CreateLiveTargetRequestSchema,
  LiveOptInRequestSchema,
  OrgKillSwitchRequestSchema,
  UpdateLiveCapsRequestSchema,
  VerifyLiveTargetRequestSchema,
} from '@audit/shared';
import type {
  CreateLiveTargetRequest,
  LiveAuditEntryDto,
  LiveChallengeDto,
  LiveOptInRequest,
  LiveSettingsDto,
  LiveTargetDto,
  OrgKillSwitchRequest,
  UpdateLiveCapsRequest,
  VerifyLiveTargetRequest,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { LiveAuditService } from './live-audit.service';
import { LiveScanEnabledGuard } from './live-scan-enabled.guard';
import { LiveTargetsService } from './live-targets.service';
import type { VerifyResult } from './ownership.service';

const createPipe = new ZodValidationPipe(CreateLiveTargetRequestSchema);
const verifyPipe = new ZodValidationPipe(VerifyLiveTargetRequestSchema);
const capsPipe = new ZodValidationPipe(UpdateLiveCapsRequestSchema);
const optInPipe = new ZodValidationPipe(LiveOptInRequestSchema);
const killPipe = new ZodValidationPipe(OrgKillSwitchRequestSchema);

/**
 * Session-authenticated live-scan management under the global /v1 prefix (global CsrfGuard covers writes).
 * Owner-only actions are checked in LiveTargetsService (role comes from the session, never from the body).
 * Reads, revoke and kill-switch ON work even while FEATURE_LIVE_SCAN_ENABLED is false: seeing state and stopping
 * things must never be blocked. Create/verify/opt-in are behind LiveScanEnabledGuard.
 * Route order: all paths are static or `live/targets/:id/<verb>`; no clash with other controllers (prefix 'live/').
 */
@Controller('live')
@UseGuards(SessionGuard)
export class LiveTargetsController {
  constructor(
    private readonly svc: LiveTargetsService,
    private readonly audit: LiveAuditService,
  ) {}

  @Get('settings')
  @RequirePermission('projects.read')
  @Header('Cache-Control', 'no-store')
  settings(@CurrentUser() user: AuthUser): Promise<LiveSettingsDto> {
    return this.svc.getSettings(user);
  }

  @Put('settings/opt-in')
  @RequirePermission('live.manage')
  @UseGuards(LiveScanEnabledGuard)
  @HttpCode(204)
  async optIn(@CurrentUser() user: AuthUser, @Body(optInPipe) body: LiveOptInRequest): Promise<void> {
    await this.svc.setOptIn(user, body.enabled, body.ackVersion, body.ackConfirmed);
  }

  @Put('settings/kill-switch')
  @RequirePermission('audits.run')
  @Header('Cache-Control', 'no-store')
  killSwitch(@CurrentUser() user: AuthUser, @Body(killPipe) body: OrgKillSwitchRequest): Promise<{ killedLeases: number }> {
    return this.svc.setOrgKill(user, body.active, body.reason);
  }

  @Get('targets')
  @RequirePermission('projects.read')
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: AuthUser): Promise<LiveTargetDto[]> {
    return this.svc.list(user);
  }

  @Post('targets')
  @RequirePermission('live.manage')
  @UseGuards(LiveScanEnabledGuard)
  create(
    @CurrentUser() user: AuthUser,
    @Body(createPipe) body: CreateLiveTargetRequest,
  ): Promise<{ target: LiveTargetDto; challenge: LiveChallengeDto }> {
    return this.svc.create(user, body.baseUrl, body.projectId);
  }

  @Get('targets/:id/challenge')
  @RequirePermission('projects.read')
  @Header('Cache-Control', 'no-store')
  challenge(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<LiveChallengeDto> {
    return this.svc.challenge(user, id);
  }

  @Post('targets/:id/verify')
  @RequirePermission('live.manage')
  @UseGuards(LiveScanEnabledGuard)
  @HttpCode(200)
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(verifyPipe) body: VerifyLiveTargetRequest,
  ): Promise<VerifyResult> {
    return this.svc.verify(user, id, body.method);
  }

  @Post('targets/:id/revoke')
  @RequirePermission('live.manage')
  @HttpCode(204)
  async revoke(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.svc.revoke(user, id);
  }

  @Put('targets/:id/caps')
  @RequirePermission('live.manage')
  @HttpCode(204)
  async caps(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(capsPipe) body: UpdateLiveCapsRequest,
  ): Promise<void> {
    await this.svc.setTargetCaps(user, id, body.caps);
  }

  @Get('audit')
  @RequirePermission('projects.read')
  @Header('Cache-Control', 'no-store')
  auditTrail(@CurrentUser() user: AuthUser): Promise<LiveAuditEntryDto[]> {
    return this.audit.list(user.orgId, user.userId, 100);
  }
}
