import { DynamicModule, Module, Type } from '@nestjs/common';
import { AuthModule } from '../auth';
import { BillingModule } from '../billing/billing.module';
import { DbModule } from '../db/db.module';
import { AiEnabledGuard } from './ai-enabled.guard';
import { AiInternalController } from './ai-internal.controller';
import { AiSettingsController } from './ai-settings.controller';
import { AiSettingsService } from './ai-settings.service';
import { AiUsageService } from './ai-usage.service';
import { LLM_CONFIG, loadLlmConfig } from './llm.config';
import type { LlmConfig } from './llm.config';
import { LLM_HTTP_CLIENT, LLM_KEY_RESOLVER, LLM_SLEEP } from './llm.types';
import type { ApiKeyResolver, HttpClient } from './llm.types';
import { LLM_PROVIDERS, LlmGatewayService } from './llm-gateway.service';
import { LlmDebugPurgeService } from './llm-debug-purge.service';
import { LlmMeteringService } from './llm-metering.service';
import { EnvApiKeyResolver, UnwiredHttpClient } from './providers/defaults';
import { buildProviders } from './providers/provider-registry';
import { InMemoryLlmResponseCache, LLM_RESPONSE_CACHE } from './response-cache';

export interface LlmModuleOptions {
  /** Real network client (timeouts, no redirects, egress allowlist). Default: UnwiredHttpClient, which refuses every call. */
  httpClient?: Type<HttpClient>;
  /** Secret-manager aware key resolver (needed for the BYOK tier). Default: env-only, BYOK fails closed. */
  keyResolver?: Type<ApiKeyResolver>;
}

/**
 * LLM gateway module. Import ONCE in AppModule: `LlmModule.register({ httpClient: ..., keyResolver: ... })`
 * (it is global, so other feature modules (3b, 3c, 4b, ...) just inject LlmGatewayService; they never construct providers
 * or HTTP clients themselves). `LlmModule.register()` with no options gives the safe defaults.
 * With FEATURE_AI_ENABLED off, LLM_CONFIG is null, no provider is built, and every route and every gateway call answers
 * ai_disabled.
 */
@Module({})
export class LlmModule {
  static register(opts: LlmModuleOptions = {}): DynamicModule {
    return {
      module: LlmModule,
      // Global: other feature modules inject LlmGatewayService without importing (and so duplicating) this module.
      global: true,
      imports: [DbModule, AuthModule, BillingModule], // BillingModule: UsageService for the llm_cost_micros meter
      controllers: [AiSettingsController, AiInternalController],
      providers: [
        AiEnabledGuard,
        AiSettingsService,
        AiUsageService,
        LlmMeteringService,
        LlmDebugPurgeService,
        LlmGatewayService,
        { provide: LLM_CONFIG, useFactory: (): LlmConfig | null => loadLlmConfig() },
        { provide: LLM_HTTP_CLIENT, useClass: opts.httpClient ?? UnwiredHttpClient },
        { provide: LLM_KEY_RESOLVER, useClass: opts.keyResolver ?? EnvApiKeyResolver },
        {
          provide: LLM_PROVIDERS,
          inject: [LLM_CONFIG, LLM_HTTP_CLIENT],
          useFactory: (config: LlmConfig | null, http: HttpClient) => (config ? buildProviders(config, http) : new Map()),
        },
        {
          provide: LLM_RESPONSE_CACHE,
          inject: [LLM_CONFIG],
          useFactory: (config: LlmConfig | null) =>
            new InMemoryLlmResponseCache((config?.cache.ttlSeconds ?? 0) * 1000, config?.cache.maxEntries ?? 0),
        },
        { provide: LLM_SLEEP, useValue: (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)) },
      ],
      exports: [LlmGatewayService, AiSettingsService, LLM_CONFIG],
    };
  }
}
