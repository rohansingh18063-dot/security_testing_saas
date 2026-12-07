import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { decryptSecret, deriveKey, encryptSecret, parseMasterKey } from '../auth/mfa/crypto';

export const SECRET_KEY_SOURCE = Symbol('NOTIFY_SECRET_KEY_SOURCE');

/** HKDF label: one master key, a distinct derived key per purpose (same scheme as the MFA module). */
const KEY_INFO_WEBHOOK = 'audit-saas/notifications/webhook-secret/v1';

/** Prefix makes a leaked secret recognisable to secret scanners and humans. Not a real provider's format. */
export const SIGNING_SECRET_PREFIX = 'adwh_';

/** 32 random bytes, base64url: 256 bits of entropy. Shown to the owner ONCE, then only the ciphertext exists. */
export function generateSigningSecret(): string {
  return SIGNING_SECRET_PREFIX + randomBytes(32).toString('base64url');
}

/**
 * Encrypts webhook signing secrets at rest (AES-256-GCM via auth/mfa/crypto.ts). The destination id is the AAD, so a
 * ciphertext copied onto another destination fails authentication. The master key is NOTIFY_SECRET_KEY
 * (32 random bytes, base64), read at call time. Errors are fixed strings: no key, plaintext or ciphertext is ever
 * included, and nothing here logs.
 * NOTE: when workstream 7b (tenant keys / BYOK) lands, encrypt/decrypt can switch to the tenant key without a
 * schema change (the column is opaque bytea); that is an open question in the integration note.
 */
@Injectable()
export class SecretBox {
  /** Tests inject a key source through SECRET_KEY_SOURCE; production leaves it unset and reads the env. */
  constructor(@Optional() @Inject(SECRET_KEY_SOURCE) private readonly readKey: (() => string | undefined) | null = null) {}

  private key(): Buffer {
    try {
      return deriveKey(parseMasterKey((this.readKey ?? (() => process.env.NOTIFY_SECRET_KEY))()), KEY_INFO_WEBHOOK);
    } catch {
      // parseMasterKey's messages name the MFA variable; replace with ours.
      throw new Error('NOTIFY_SECRET_KEY is not set or is not 32 base64 bytes');
    }
  }

  /** True when webhook destinations can be created (the key is present and valid). */
  isConfigured(): boolean {
    try {
      this.key();
      return true;
    } catch {
      return false;
    }
  }

  encrypt(secret: string, destinationId: string): Buffer {
    return encryptSecret(Buffer.from(secret, 'utf8'), this.key(), destinationId);
  }

  decrypt(blob: Buffer, destinationId: string): string {
    return decryptSecret(blob, this.key(), destinationId).toString('utf8');
  }
}
