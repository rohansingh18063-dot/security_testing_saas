import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { KEY_PURPOSES } from '@audit/shared';
import type { KeyPurpose } from '@audit/shared';
import { CryptoKeysError } from './crypto-keys.errors';

/**
 * Pure AES-256-GCM envelope format. No I/O, no key lookup: callers pass the plaintext DEK.
 *
 * Wire format (one ASCII string, safe for a text column):
 *   ek1.<dekVersion>.<nonce b64url, 12 bytes>.<ciphertext b64url>.<tag b64url, 16 bytes>
 *
 * Nonce uniqueness: every encryption draws a fresh 96-bit nonce from the OS CSPRNG. With random nonces the collision
 * risk under one key stays negligible only while the number of messages per key is far below 2^32 (NIST SP 800-38D).
 * That bound is enforced by POLICY, not by a counter: DEKs are rotated on a schedule (CRYPTO_DEK_MAX_AGE_DAYS) and the
 * volume here (a few secrets per org) is many orders of magnitude lower. Do NOT use this module for bulk data.
 *
 * AAD (authenticated, not encrypted) binds: format version, org id, purpose, DEK version and an optional record id.
 * A ciphertext copied to another org, another column (purpose) or another row (recordId) fails the GCM tag check.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ENVELOPE_PREFIX = 'ek1';
export const DEK_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface EnvelopeBinding {
  orgId: string;
  purpose: KeyPurpose;
  dekVersion: number;
  /** Row id (uuid) the value belongs to. Include it for any column that stores one value per row. */
  recordId?: string;
}

/** Deterministic AAD. Fields are fixed-vocabulary or UUIDs (validated), so no delimiter-injection ambiguity. */
export function buildAad(b: EnvelopeBinding): Buffer {
  assertBinding(b);
  const parts = [`audit-envelope/v1`, `org=${b.orgId.toLowerCase()}`, `purpose=${b.purpose}`, `dek=${b.dekVersion}`];
  if (b.recordId !== undefined) parts.push(`rec=${b.recordId.toLowerCase()}`);
  return Buffer.from(parts.join('|'), 'utf8');
}

function assertBinding(b: EnvelopeBinding): void {
  if (!UUID_RE.test(b.orgId)) throw new CryptoKeysError('invalid_input', 'orgId must be a UUID');
  if (!(KEY_PURPOSES as readonly string[]).includes(b.purpose)) throw new CryptoKeysError('invalid_input', 'unknown key purpose');
  if (!Number.isInteger(b.dekVersion) || b.dekVersion < 1) throw new CryptoKeysError('invalid_input', 'dekVersion must be a positive integer');
  if (b.recordId !== undefined && !UUID_RE.test(b.recordId)) throw new CryptoKeysError('invalid_input', 'recordId must be a UUID');
}

function assertDek(dek: Buffer): void {
  if (!Buffer.isBuffer(dek) || dek.length !== DEK_BYTES) throw new CryptoKeysError('invalid_input', 'a DEK must be exactly 32 bytes');
}

export function encryptEnvelope(dek: Buffer, binding: EnvelopeBinding, plaintext: string | Buffer): string {
  assertDek(dek);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', dek, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(buildAad(binding));
  const pt = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  const ct = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENVELOPE_PREFIX, String(binding.dekVersion), b64(nonce), b64(ct), b64(tag)].join('.');
}

/** Parses the envelope header WITHOUT decrypting, so the caller can pick the right DEK version. */
export function parseEnvelope(envelope: string): { dekVersion: number; nonce: Buffer; ciphertext: Buffer; tag: Buffer } {
  if (typeof envelope !== 'string' || envelope.length > 8192) throw new CryptoKeysError('malformed_envelope', 'malformed envelope');
  const parts = envelope.split('.');
  if (parts.length !== 5 || parts[0] !== ENVELOPE_PREFIX || !/^[1-9]\d{0,8}$/.test(parts[1]!)) {
    throw new CryptoKeysError('malformed_envelope', 'malformed envelope');
  }
  const nonce = unb64(parts[2]!);
  const ciphertext = unb64(parts[3]!);
  const tag = unb64(parts[4]!);
  if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) throw new CryptoKeysError('malformed_envelope', 'malformed envelope');
  return { dekVersion: Number(parts[1]), nonce, ciphertext, tag };
}

/**
 * Decrypts and authenticates. ANY failure (wrong key, wrong org/purpose/record in the AAD, tampering) throws the same
 * generic 'decrypt_failed' error: the caller learns nothing about which part mismatched.
 * binding.dekVersion must equal the version in the envelope header (the header is not trusted to choose the AAD).
 */
export function decryptEnvelope(dek: Buffer, binding: EnvelopeBinding, envelope: string): Buffer {
  assertDek(dek);
  const p = parseEnvelope(envelope);
  if (p.dekVersion !== binding.dekVersion) throw new CryptoKeysError('decrypt_failed', 'decryption failed');
  try {
    const decipher = createDecipheriv('aes-256-gcm', dek, p.nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(buildAad(binding));
    decipher.setAuthTag(p.tag);
    return Buffer.concat([decipher.update(p.ciphertext), decipher.final()]);
  } catch {
    throw new CryptoKeysError('decrypt_failed', 'decryption failed');
  }
}

export function decryptEnvelopeToString(dek: Buffer, binding: EnvelopeBinding, envelope: string): string {
  const buf = decryptEnvelope(dek, binding, envelope);
  try {
    return buf.toString('utf8');
  } finally {
    buf.fill(0); // best effort: the JS string copy cannot be wiped, the Buffer can
  }
}

const b64 = (b: Buffer): string => b.toString('base64url');
function unb64(s: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new CryptoKeysError('malformed_envelope', 'malformed envelope');
  return Buffer.from(s, 'base64url');
}
