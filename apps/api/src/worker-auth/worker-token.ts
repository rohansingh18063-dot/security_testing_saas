import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed, short-lived token for worker calls to /v1/internal/detect/*, /v1/internal/audits/*, /v1/internal/deletions/*, /v1/internal/github/*
 * and the Phase 3-7 scopes (ai, sandbox, remediation, live).
 * Format: base64url(JSON{typ,orgId,scope,auditId?,snapshotId?,exp}) + '.' + base64url(HMAC-SHA256(WORKER_TOKEN_SECRET, payloadPart)).
 * A different secret from INGEST_JOB_SECRET plus typ:'worker' and a scope mean an ingest token (or a
 * detect token on an audit route) can never be replayed here.
 */

export const DEFAULT_WORKER_TOKEN_TTL_SECONDS = 2 * 60 * 60;
const MIN_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 'delete' (Sprint 12, source deletion) tokens are bound to one source_deletions row through deletionId.
// 'github' (Phase 2) tokens are bound to one project through projectId (clone-token, ingest-result).
// Phase 3-7 scopes: 'ai' (bound to auditId), 'sandbox' (bound to one sandbox run through sandboxRunId),
// 'remediation' (bound to the patch's snapshotId), 'live' (org-bound only; the lease id travels in the body).
// ONE list: sign, verify and the type all derive from it (no hand-written allow-lists to drift apart).
export const WORKER_SCOPES = ['detect', 'audit', 'delete', 'github', 'ai', 'sandbox', 'remediation', 'live'] as const;
export type WorkerScope = (typeof WORKER_SCOPES)[number];
const isScope = (s: unknown): s is WorkerScope =>
  typeof s === 'string' && (WORKER_SCOPES as readonly string[]).includes(s);

export interface WorkerTokenPayload {
  orgId: string;
  scope: WorkerScope;
  auditId?: string;
  snapshotId?: string;
  deletionId?: string;
  projectId?: string;
  sandboxRunId?: string;
}

/** The only error verifyWorkerToken throws for bad input. Messages never echo token content. */
export class InvalidWorkerTokenError extends Error {
  constructor(reason: string) {
    super(`Invalid worker token: ${reason}`);
    this.name = 'InvalidWorkerTokenError';
  }
}

// Read at call time so tests and late env loading work. ConfigModule loads .env into process.env,
// the same source ConfigService reads; these are plain functions outside DI (like job-token.ts).
function getSecret(): string {
  const secret = process.env.WORKER_TOKEN_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    // Misconfiguration, not bad input: a plain Error (surfaces as 500, never as a token failure).
    throw new Error(`WORKER_TOKEN_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters`);
  }
  return secret;
}

const b64url = (buf: Buffer): string => buf.toString('base64url');

function mac(secret: string, payloadPart: string): Buffer {
  return createHmac('sha256', secret).update(payloadPart).digest();
}

export function signWorkerToken(
  payload: WorkerTokenPayload,
  ttlSeconds: number = DEFAULT_WORKER_TOKEN_TTL_SECONDS,
): string {
  if (!isScope(payload.scope)) throw new Error('invalid scope');
  if (!UUID_RE.test(payload.orgId)) throw new Error('orgId must be a UUID');
  if (payload.auditId !== undefined && !UUID_RE.test(payload.auditId)) throw new Error('auditId must be a UUID');
  if (payload.snapshotId !== undefined && !UUID_RE.test(payload.snapshotId)) {
    throw new Error('snapshotId must be a UUID');
  }
  if (payload.deletionId !== undefined && !UUID_RE.test(payload.deletionId)) {
    throw new Error('deletionId must be a UUID');
  }
  if (payload.projectId !== undefined && !UUID_RE.test(payload.projectId)) throw new Error('projectId must be a UUID');
  if (payload.sandboxRunId !== undefined && !UUID_RE.test(payload.sandboxRunId)) {
    throw new Error('sandboxRunId must be a UUID');
  }
  if (payload.scope === 'github' && payload.projectId === undefined) throw new Error('github tokens need a projectId');
  if (payload.scope === 'ai' && payload.auditId === undefined) throw new Error('ai tokens need an auditId');
  if (payload.scope === 'sandbox' && payload.sandboxRunId === undefined) {
    throw new Error('sandbox tokens need a sandboxRunId');
  }
  if (payload.scope === 'remediation' && payload.snapshotId === undefined) {
    throw new Error('remediation tokens need a snapshotId');
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new Error('ttlSeconds must be positive');
  const exp = Math.floor(Date.now() / 1000) + Math.floor(ttlSeconds);
  const body: Record<string, unknown> = { typ: 'worker', orgId: payload.orgId, scope: payload.scope, exp };
  if (payload.auditId !== undefined) body.auditId = payload.auditId;
  if (payload.snapshotId !== undefined) body.snapshotId = payload.snapshotId;
  if (payload.deletionId !== undefined) body.deletionId = payload.deletionId;
  if (payload.projectId !== undefined) body.projectId = payload.projectId;
  if (payload.sandboxRunId !== undefined) body.sandboxRunId = payload.sandboxRunId;
  const payloadPart = b64url(Buffer.from(JSON.stringify(body)));
  return `${payloadPart}.${b64url(mac(getSecret(), payloadPart))}`;
}

export function verifyWorkerToken(token: string, expected: { scope: WorkerScope }): WorkerTokenPayload {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new InvalidWorkerTokenError('malformed');
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new InvalidWorkerTokenError('malformed');
  const [payloadPart, sigPart] = parts;

  // Signature first: nothing attacker-controlled is parsed until it authenticates.
  const expectedMac = mac(getSecret(), payloadPart);
  const given = Buffer.from(sigPart, 'base64url');
  if (given.length !== expectedMac.length || !timingSafeEqual(given, expectedMac)) {
    throw new InvalidWorkerTokenError('bad signature');
  }

  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidWorkerTokenError('malformed');
  }
  const d = data as {
    typ?: unknown;
    orgId?: unknown;
    scope?: unknown;
    auditId?: unknown;
    snapshotId?: unknown;
    deletionId?: unknown;
    projectId?: unknown;
    sandboxRunId?: unknown;
    exp?: unknown;
  };
  if (
    typeof d !== 'object' ||
    d === null ||
    d.typ !== 'worker' ||
    typeof d.orgId !== 'string' ||
    !UUID_RE.test(d.orgId) ||
    !isScope(d.scope) ||
    (d.auditId !== undefined && (typeof d.auditId !== 'string' || !UUID_RE.test(d.auditId))) ||
    (d.snapshotId !== undefined && (typeof d.snapshotId !== 'string' || !UUID_RE.test(d.snapshotId))) ||
    (d.deletionId !== undefined && (typeof d.deletionId !== 'string' || !UUID_RE.test(d.deletionId))) ||
    (d.projectId !== undefined && (typeof d.projectId !== 'string' || !UUID_RE.test(d.projectId))) ||
    (d.sandboxRunId !== undefined && (typeof d.sandboxRunId !== 'string' || !UUID_RE.test(d.sandboxRunId))) ||
    typeof d.exp !== 'number' ||
    !Number.isFinite(d.exp)
  ) {
    throw new InvalidWorkerTokenError('malformed');
  }
  if (d.exp <= Math.floor(Date.now() / 1000)) throw new InvalidWorkerTokenError('expired');
  if (d.scope !== expected.scope) throw new InvalidWorkerTokenError('wrong scope');

  const out: WorkerTokenPayload = { orgId: d.orgId, scope: d.scope };
  if (d.auditId !== undefined) out.auditId = d.auditId as string;
  if (d.snapshotId !== undefined) out.snapshotId = d.snapshotId as string;
  if (d.deletionId !== undefined) out.deletionId = d.deletionId as string;
  if (d.projectId !== undefined) out.projectId = d.projectId as string;
  if (d.sandboxRunId !== undefined) out.sandboxRunId = d.sandboxRunId as string;
  // Per-scope required fields are re-checked on verify (a validly signed token missing them is refused).
  if (
    (out.scope === 'github' && out.projectId === undefined) ||
    (out.scope === 'ai' && out.auditId === undefined) ||
    (out.scope === 'sandbox' && out.sandboxRunId === undefined) ||
    (out.scope === 'remediation' && out.snapshotId === undefined)
  ) {
    throw new InvalidWorkerTokenError('malformed');
  }
  return out;
}
