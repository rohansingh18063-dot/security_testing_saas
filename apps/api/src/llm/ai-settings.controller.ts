import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import type { AiSettingsDto, AiUsageDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { AiEnabledGuard } from './ai-enabled.guard';
import { AiSettingsService } from './ai-settings.service';
import { AiUsageService } from './ai-usage.service';

/**
 * Org AI settings and usage. Session routes (cookie + the global CsrfGuard for PUT). main.ts sets the global prefix 'v1'.
 * AiEnabledGuard is first: with FEATURE_AI_ENABLED off every route answers 503 ai_disabled before any session or DB work.
 *  GET /v1/org/ai-settings   owner only
 *  PUT /v1/org/ai-settings   owner only; partial update; writes audit_log rows
 *  GET /v1/org/ai-usage      any member of the org (counts and cost only; never prompts or replies)
 * Route order: all literals, nothing parameterised, so no ordering constraint with other 'org/*' routes.
 */
@Controller('org')
@UseGuards(AiEnabledGuard, SessionGuard)
export class AiSettingsController {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly usage: AiUsageService,
  ) {}

  @Get('ai-settings')
  @RequirePermission('ai.settings.manage')
  get(@CurrentUser() user: AuthUser): Promise<AiSettingsDto> {
    return this.settings.getSettings(user);
  }

  @Put('ai-settings')
  @RequirePermission('ai.settings.manage')
  update(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<AiSettingsDto> {
    return this.settings.updateSettings(user, body);
  }

  @Get('ai-usage')
  getUsage(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<AiUsageDto> {
    return this.usage.usage(user, query);
  }
}
