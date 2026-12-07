import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import type { ByokKeyDto, EncryptionStatusDto, LlmEndpointDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { AiEnabledGuard } from '../llm/ai-enabled.guard';
import { ByokSecretsService } from './byok-secrets.service';
import { EncryptionStatusService } from './encryption-status.service';
import { LlmEndpointService } from './llm-endpoint.service';

/**
 * Session routes (cookie + the global CsrfGuard for POST). main.ts sets the global prefix 'v1'. Owner only.
 *   GET  /v1/org/encryption            key state (metadata only)
 *   GET  /v1/org/byok-keys             stored key metadata (never the key, not even a prefix)
 *   POST /v1/org/byok-keys             create or replace a key   body { ref, provider, secret }
 *   POST /v1/org/byok-keys/revoke      revoke                    body { ref }
 *   GET  /v1/org/llm-endpoints         self-hosted endpoints
 *   POST /v1/org/llm-endpoints         create or update          body { name, baseUrl, model, apiKeyRef? }
 *   POST /v1/org/llm-endpoints/disable disable                   body { name }
 * AiEnabledGuard is first: with FEATURE_AI_ENABLED off every route answers 503 ai_disabled before any session or DB work
 * (BYOK and self-hosted endpoints exist only to serve the AI feature). /org/encryption is NOT behind it: key state is
 * meaningful for 7a/7d data too.
 * Route order: all literals, nothing parameterised, so no ordering constraint with other 'org/*' routes.
 * The POST body of /org/byok-keys carries a secret: the request logger MUST NOT log bodies (integration note).
 */
@Controller('org')
export class CryptoKeysController {
  constructor(
    private readonly status: EncryptionStatusService,
    private readonly byok: ByokSecretsService,
    private readonly endpoints: LlmEndpointService,
  ) {}

  @Get('encryption')
  @UseGuards(SessionGuard)
  @RequirePermission('keys.manage')
  encryption(@CurrentUser() user: AuthUser): Promise<EncryptionStatusDto> {
    return this.status.get(user);
  }

  @Get('byok-keys')
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  listKeys(@CurrentUser() user: AuthUser): Promise<ByokKeyDto[]> {
    return this.byok.listKeys(user);
  }

  @Post('byok-keys')
  @HttpCode(200)
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  setKey(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<ByokKeyDto> {
    return this.byok.setKey(user, body);
  }

  @Post('byok-keys/revoke')
  @HttpCode(200)
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  revokeKey(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<ByokKeyDto> {
    return this.byok.revokeKey(user, body);
  }

  @Get('llm-endpoints')
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  listEndpoints(@CurrentUser() user: AuthUser): Promise<LlmEndpointDto[]> {
    return this.endpoints.list(user);
  }

  @Post('llm-endpoints')
  @HttpCode(200)
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  setEndpoint(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<LlmEndpointDto> {
    return this.endpoints.set(user, body);
  }

  @Post('llm-endpoints/disable')
  @HttpCode(200)
  @UseGuards(AiEnabledGuard, SessionGuard)
  @RequirePermission('keys.manage')
  disableEndpoint(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<LlmEndpointDto> {
    return this.endpoints.disable(user, body);
  }
}
