import { Injectable } from '@nestjs/common';
import type { ApiKeyResolver } from '../llm/llm.types';
import { EnvApiKeyResolver } from '../llm/providers/defaults';
import { ByokSecretsService } from './byok-secrets.service';

/**
 * The key resolver for `LlmModule.register({ keyResolver: ByokKeyResolver })` (integration plan 1.4.8, note 7b).
 * Operator keys: environment variables named in the LLM config (3a's EnvApiKeyResolver, unchanged).
 * BYOK keys: decrypted on demand from the tenant's envelope-encrypted secret by ByokSecretsService, which returns
 * null (the gateway then fails closed) for a missing, revoked or shredded key. The plaintext goes only to the adapter.
 * Register it only when AI is to be enabled; the default `LlmModule.register()` resolver always answers null for BYOK.
 * Needs the global CryptoKeysModule (ByokSecretsService).
 */
@Injectable()
export class ByokKeyResolver implements ApiKeyResolver {
  private readonly env = new EnvApiKeyResolver();

  constructor(private readonly byok: ByokSecretsService) {}

  operatorKey(envName: string): string | null {
    return this.env.operatorKey(envName);
  }

  byokKey(orgId: string, ref: string): Promise<string | null> {
    return this.byok.byokKey(orgId, ref);
  }
}
