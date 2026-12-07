import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed, short-lived token the ingest worker presents to POST /v1/internal/ingest/result.
 * Format: base64url(JSON{orgId,uploadId,exp}) + '.' + base64url(HMAC-SHA256(INGEST_JOB_SECRET, payloadPart)).
 * It binds one worker job to one (org, upload) pair, so a leaked token cannot report on other uploads.
 */

export const DEFAULT_JOB_TOKEN_TTL_SECONDS = 2 * 60 * 60;
const MIN_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface JobTokenPayload {
  orgId: string;
  uploadId: string;
}

/** The only error verifyJobToken throws for bad input. Messages never echo token content. */
export class InvalidJobTokenError extends Error {
  constructor(reason: string) {
    super(`Invalid job token: ${reason}`);
    this.name = 'InvalidJobTokenError';
  }
}

// Read at call time (not import time) so tests and late env loading work. ConfigModule loads .env into
// process.env and ConfigService reads the same source; these helpers are plain functions outside DI.
function getSecret(): string {
  const secret = process.env.INGEST_JOB_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    // Misconfiguration, not bad input: a plain Error (surfaces as 500, never as a token failure).
    throw new Error(`INGEST_JOB_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters`);
  }
  return secret;
}

const b64url = (buf: Buffer): string => buf.toString('base64url');

function mac(secret: string, payloadPart: string): Buffer {
  return createHmac('sha256', secret).update(payloadPart).digest();
}

export function signJobToken(
  payload: JobTokenPayload,
  ttlSeconds: number = DEFAULT_JOB_TOKEN_TTL_SECONDS,
): string {
  if (!UUID_RE.test(payload.orgId) || !UUID_RE.test(payload.uploadId)) {
    throw new Error('orgId and uploadId must be UUIDs');
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new Error('ttlSeconds must be positive');
  const exp = Math.floor(Date.now() / 1000) + Math.floor(ttlSeconds);
  const payloadPart = b64url(Buffer.from(JSON.stringify({ orgId: payload.orgId, uploadId: payload.uploadId, exp })));
  return `${payloadPart}.${b64url(mac(getSecret(), payloadPart))}`;
}

export function verifyJobToken(token: string): JobTokenPayload {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new InvalidJobTokenError('malformed');
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new InvalidJobTokenError('malformed');
  const [payloadPart, sigPart] = parts;

  // Signature first: nothing attacker-controlled is parsed until it authenticates.
  const expected = mac(getSecret(), payloadPart);
  const given = Buffer.from(sigPart, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new InvalidJobTokenError('bad signature');
  }

  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidJobTokenError('malformed');
  }
  const d = data as { orgId?: unknown; uploadId?: unknown; exp?: unknown };
  if (
    typeof d !== 'object' ||
    d === null ||
    typeof d.orgId !== 'string' ||
    typeof d.uploadId !== 'string' ||
    !UUID_RE.test(d.orgId) ||
    !UUID_RE.test(d.uploadId) ||
    typeof d.exp !== 'number' ||
    !Number.isFinite(d.exp)
  ) {
    throw new InvalidJobTokenError('malformed');
  }
  if (d.exp <= Math.floor(Date.now() / 1000)) throw new InvalidJobTokenError('expired');
  return { orgId: d.orgId, uploadId: d.uploadId };
}
