import type { ArchitectureIngestRequest, QualityIngestRequest } from '@audit/shared';

/**
 * Phase 2 (workstream B) additions to the internal API client. Kept as its own file on purpose: the
 * integrator keeps it as is and makes two small edits to the live api-client.ts (see
 * phase2/integration/b3-worker-quality-arch.md):
 *   1. `export interface ApiClient extends Phase2ApiMethods { ... }`  (and `export type CallFn` for `call`)
 *   2. in createApiClient's returned object: `...createPhase2ApiMethods(call, auditPath, o.timeoutMs),`
 *
 * Both endpoints are token-authenticated (worker token scope 'audit'), idempotent on the API side
 * (INSERT ... ON CONFLICT DO NOTHING), so the client's network/5xx retry is safe.
 */

/** Same signature as the private `call` helper inside createApiClient. */
export type CallFn = (method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs?: number) => Promise<unknown>;

export interface Phase2ApiMethods {
  /** Module 10: the three diagram graphs (up to 2000 nodes / 10000 edges each: a large body, so a longer timeout). */
  postArchitecture(auditId: string, body: ArchitectureIngestRequest): Promise<void>;
  /** Module 09: code metrics (lists capped at 500 / 200 cycles / 1000 orphans). */
  postQuality(auditId: string, body: QualityIngestRequest): Promise<void>;
}

export function createPhase2ApiMethods(
  call: CallFn,
  auditPath: (auditId: string) => string,
  baseTimeoutMs?: number,
): Phase2ApiMethods {
  const base = baseTimeoutMs ?? 15_000;
  return {
    async postArchitecture(auditId, body) {
      // Response body is not used (the response shape of b5's endpoint is not fixed by the contract).
      await call('POST', `${auditPath(auditId)}/architecture`, body, Math.max(base, 60_000));
    },
    async postQuality(auditId, body) {
      await call('POST', `${auditPath(auditId)}/quality`, body, Math.max(base, 30_000));
    },
  };
}
