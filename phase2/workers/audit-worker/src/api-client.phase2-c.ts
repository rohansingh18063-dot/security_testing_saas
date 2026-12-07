import type { ApiInventoryIngestRequest, DbSchemaIngestRequest } from '@audit/shared';

/**
 * Phase 2 workstream C additions to the internal API client (modules 03 and 04). Staged as its own file:
 * the integrator keeps it and makes the same two small edits to the live api-client.ts that workstream B's
 * api-client.phase2.ts needs (see phase2/integration/c3-worker-api-db-runners.md):
 *   1. `export interface ApiClient extends Phase2CApiMethods { ... }`  (and export the `call` helper type)
 *   2. in createApiClient's returned object: `...createPhase2CApiMethods(call, auditPath, o.timeoutMs),`
 * If B's file is also integrated, both spreads go in; the two interfaces do not overlap.
 *
 * Both endpoints (owner c4/c5, packages/shared api-inventory-api.ts and db-schema-api.ts) are token-authenticated
 * (worker token scope 'audit'), strict (unknown keys are rejected) and idempotent (a repeat inserts 0 rows), so this
 * client's network/5xx retry is safe. The request types are the shared zod-inferred ones, so a schema change breaks
 * the runners' compile instead of failing at run time.
 */

export type { ApiInventoryIngestRequest, DbSchemaIngestRequest };

/** Same signature as the private `call` helper inside createApiClient (named apart from workstream B's CallFn so both can be imported). */
export type PhaseCCallFn =(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs?: number) => Promise<unknown>;

export interface Phase2CApiMethods {
  /** Module 03: the endpoint inventory (its own table; not findings). Up to 5000 rows: a larger body, so a longer timeout. */
  postApiInventory(auditId: string, body: ApiInventoryIngestRequest): Promise<void>;
  /** Module 04: entities and relations from the static schema parsers (up to 15 MB of JSON). */
  postDbSchema(auditId: string, body: DbSchemaIngestRequest): Promise<void>;
}

export function createPhase2CApiMethods(
  call: PhaseCCallFn,
  auditPath: (auditId: string) => string,
  baseTimeoutMs?: number,
): Phase2CApiMethods {
  const base = baseTimeoutMs ?? 15_000;
  return {
    async postApiInventory(auditId, body) {
      // The response body ({ received, inserted }) is not used.
      await call('POST', `${auditPath(auditId)}/api-inventory`, body, Math.max(base, 60_000));
    },
    async postDbSchema(auditId, body) {
      await call('POST', `${auditPath(auditId)}/db-schema`, body, Math.max(base, 60_000));
    },
  };
}
