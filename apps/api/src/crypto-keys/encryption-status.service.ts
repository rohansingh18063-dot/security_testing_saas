import { Inject, Injectable } from '@nestjs/common';
import type { EncryptionStatusDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { KEK_PROVIDER } from './crypto-keys.tokens';
import type { KekProvider } from './kek-provider';
import { KEY_STORE } from './key-store';
import type { KeyStore } from './key-store';

/** Read-only, metadata-only view of the org's key state for the owner. Never touches key bytes. */
@Injectable()
export class EncryptionStatusService {
  constructor(
    @Inject(KEY_STORE) private readonly store: KeyStore,
    @Inject(KEK_PROVIDER) private readonly kek: KekProvider,
  ) {}

  async get(user: AuthUser): Promise<EncryptionStatusDto> {
    const rows = await this.store.list(user.orgId);
    const shredded = rows.some((r) => r.status === 'shredded');
    const active = rows.find((r) => r.status === 'active');
    return {
      keyState: shredded ? 'shredded' : active ? 'active' : 'none',
      activeKeyVersion: active?.version ?? null,
      activeSince: active ? active.createdAt.toISOString() : null,
      olderVersionsRetained: rows.filter((r) => r.status === 'decrypt_only').length,
      kekProvider: this.kek.kind,
      note:
        this.kek.kind === 'local-dev'
          ? 'Development key provider: keys are held by the server process. This is not production-grade protection.'
          : 'Your organisation has its own data key, wrapped by a key held in the platform key management service.',
    };
  }
}
