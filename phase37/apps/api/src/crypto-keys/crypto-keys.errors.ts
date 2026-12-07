/**
 * Fixed codes only. Messages are static strings: they never contain key bytes, plaintext, ciphertext or a submitted
 * value, so they are safe to log and to return.
 */
export type CryptoKeysErrorCode =
  | 'invalid_input'
  | 'malformed_envelope'
  | 'decrypt_failed'
  | 'tenant_shredded'
  | 'key_version_unknown'
  | 'kek_unavailable'
  | 'kek_config_invalid'
  | 'conflict';

export class CryptoKeysError extends Error {
  constructor(
    readonly code: CryptoKeysErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CryptoKeysError';
  }
}
