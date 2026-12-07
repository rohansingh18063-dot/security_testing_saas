import { DynamicModule, Module, Type } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { NodeDnsPort } from '../live-targets/dns-port';
import { ByokSecretsService } from './byok-secrets.service';
import { CRYPTO_KEYS_CONFIG, loadCryptoKeysConfig } from './crypto-keys.config';
import type { CryptoKeysConfig } from './crypto-keys.config';
import { CryptoKeysController } from './crypto-keys.controller';
import { KEK_PROVIDER } from './crypto-keys.tokens';
import { EncryptionStatusService } from './encryption-status.service';
import { CloudKmsKekProvider, KMS_CLIENT, LocalDevKekProvider, UnwiredKmsClient } from './kek-provider';
import type { KekProvider, KmsClient } from './kek-provider';
import { KEY_STORE, PgKeyStore } from './key-store';
import { KeyRotationJob } from './key-rotation.job';
import { KeyRotationService } from './key-rotation.service';
import { ENDPOINT_DNS_PORT, ENDPOINT_POLICY, loadEndpointPolicy } from './llm-endpoint.guard';
import { LlmEndpointService } from './llm-endpoint.service';
import { KEYS_CLOCK, TenantKeyService } from './tenant-key.service';
import { TenantShredService } from './tenant-shred.service';

export interface CryptoKeysModuleOptions {
  /** Real KMS adapter for KEY_PROVIDER=cloud-kms. Default: UnwiredKmsClient, which fails closed on every call. */
  kmsClient?: Type<KmsClient>;
}

/**
 * Per-tenant envelope encryption, BYOK key storage and self-hosted endpoint config (Phase 7b).
 * Import ONCE in AppModule: `CryptoKeysModule.register({ kmsClient: ... })`. Global, so 7a (MFA/IdP secrets), 7d (tenant
 * deletion) and 3a (key resolver) inject TenantKeyService / TenantShredService / ByokSecretsService without importing it.
 *
 * Misconfiguration (missing or invalid key env) throws at application start on purpose: running with no usable KEK must never
 * degrade to "store plaintext". The config error names the variable, never a value.
 */
@Module({})
export class CryptoKeysModule {
  static register(opts: CryptoKeysModuleOptions = {}): DynamicModule {
    return {
      module: CryptoKeysModule,
      global: true,
      imports: [DbModule, AuthModule],
      controllers: [CryptoKeysController],
      providers: [
        { provide: CRYPTO_KEYS_CONFIG, useFactory: (): CryptoKeysConfig => loadCryptoKeysConfig() },
        opts.kmsClient ? { provide: KMS_CLIENT, useClass: opts.kmsClient } : { provide: KMS_CLIENT, useClass: UnwiredKmsClient },
        {
          provide: KEK_PROVIDER,
          inject: [CRYPTO_KEYS_CONFIG, KMS_CLIENT],
          useFactory: (cfg: CryptoKeysConfig, kms: KmsClient): KekProvider =>
            cfg.provider === 'local-dev'
              ? new LocalDevKekProvider(cfg.local!.keys, cfg.local!.current)
              : new CloudKmsKekProvider(kms, cfg.kms!.keyId, cfg.kms!.mode),
        },
        { provide: KEY_STORE, useClass: PgKeyStore },
        { provide: KEYS_CLOCK, useValue: Date.now },
        { provide: ENDPOINT_POLICY, useFactory: () => loadEndpointPolicy() },
        // Public resolvers recommended (split-horizon DNS could expose internal names to the check). Same class as 5a.
        { provide: ENDPOINT_DNS_PORT, useFactory: () => new NodeDnsPort() },
        TenantKeyService,
        KeyRotationService,
        TenantShredService,
        ByokSecretsService,
        LlmEndpointService,
        EncryptionStatusService,
        KeyRotationJob,
      ],
      exports: [TenantKeyService, KeyRotationService, TenantShredService, ByokSecretsService, LlmEndpointService],
    };
  }
}
