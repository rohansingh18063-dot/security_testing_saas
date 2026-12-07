import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  ArtifactRegisterRequest,
  DependencyIngestRequest,
  DetectResultRequest,
  FindingsIngestRequest,
  FinishRequest,
  ModuleStatusResponse,
  ModuleStatusUpdate,
  RunSpec,
  ArchitectureIngestRequest,
  QualityIngestRequest,
  ApiInventoryIngestRequest,
  DbSchemaIngestRequest,
  AdvisoryIngestRequest,
  VerificationResultRequest,
  VerifyFixJobSpec,
} from '@audit/shared';
import { log } from './log.js';

/** A 4xx answer. Final: a bad token, body or transition will not improve on retry. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The run spec as the worker reads it. Phase 2 adds the snapshot's history bundle (GitHub projects); both are
 * absent for ZIP snapshots and when the API predates Phase 2. The shared RunSpec type does not carry them yet.
 */
export type WorkerRunSpec = RunSpec & {
  historyObjectKey?: string | null;
  historyTruncated?: boolean | null;
};

/** The calls the worker makes to the internal API (CONTRACT E). One client per job: the token is per job. */
export interface ApiClient {
  getRunSpec(auditId: string): Promise<WorkerRunSpec>;
  setModuleStatus(auditId: string, moduleId: string, update: ModuleStatusUpdate): Promise<ModuleStatusResponse>;
  heartbeat(auditId: string, body: { moduleId?: string }): Promise<ModuleStatusResponse>;
  finish(auditId: string, body: FinishRequest): Promise<void>;
  postDetectResult(body: DetectResultRequest): Promise<void>;
  /**
   * Posts normalized findings (module 06: masked evidence only). Idempotent on the API side
   * (ON CONFLICT DO NOTHING), so the network/5xx retry is safe. Returns the number of NEW rows.
   */
  postFindings(auditId: string, body: FindingsIngestRequest): Promise<{ inserted: number }>;
  /** Module 05: package inventory + scan context (DB freshness, ecosystems). Idempotent (ON CONFLICT DO NOTHING). */
  postDependencies(auditId: string, body: DependencyIngestRequest): Promise<{ inserted: number }>;
  /** Module 05: registers the SBOM object the worker already uploaded to the reports bucket. */
  postArtifact(auditId: string, body: ArtifactRegisterRequest): Promise<{ registered: true }>;
  /** Module 10: the three diagram graphs (up to 2000 nodes / 10000 edges each: a large body, so a longer timeout). Idempotent. */
  postArchitecture(auditId: string, body: ArchitectureIngestRequest): Promise<void>;
  /** Module 09: code metrics (lists capped at 500 / 200 cycles / 1000 orphans). Idempotent. */
  postQuality(auditId: string, body: QualityIngestRequest): Promise<void>;
  /** Module 03: the endpoint inventory (its own table, not findings; up to 5000 rows). Idempotent. */
  postApiInventory(auditId: string, body: ApiInventoryIngestRequest): Promise<void>;
  /** Module 04: entities and relations from the static schema parsers (up to 15 MB of JSON). Idempotent. */
  postDbSchema(auditId: string, body: DbSchemaIngestRequest): Promise<void>;
  /**
   * Phase 3-7 (6a): advisory signals for modules 14/17/18/21 (up to 6 MiB of JSON). Idempotent. Optional on the type so
   * Phase 1-2 test doubles keep compiling; the advisory runner checks for it at run time and fails the module clearly.
   */
  postAdvisory?(auditId: string, body: AdvisoryIngestRequest): Promise<void>;
}

/**
 * Phase 4 (4b): the two internal remediation calls used by the verify-fix job (token scope 'remediation', bound to the
 * patch's snapshot). Same shape as VerifyFixApi in jobs/verify-fix.ts.
 */
export interface RemediationApiMethods {
  getJob(patchId: string): Promise<VerifyFixJobSpec>;
  postVerification(patchId: string, body: VerificationResultRequest): Promise<void>;
}

export interface ApiClientOpts {
  baseUrl: string;
  /** Job-scoped worker token. Sent as x-worker-token; never logged. */
  token: string;
  maxAttempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Light shape checks on what we depend on; the API is trusted but a version skew should fail loudly.
const RunSpecShape = z.object({
  orgId: z.string().min(1),
  auditId: z.string().min(1),
  snapshotObjectKey: z.string().min(1),
  modules: z.array(z.object({ moduleId: z.string().min(1) })),
  limits: z.object({
    moduleTimeoutSeconds: z.number().positive(),
    auditTimeoutSeconds: z.number().positive(),
  }),
  // Phase 2 (a4 s6): zod strips unknown keys, so these must be declared to reach the secrets runner.
  historyObjectKey: z.string().nullable().optional(),
  historyTruncated: z.boolean().nullable().optional(),
});
const InsertedShape = z.object({ inserted: z.number().int().min(0) });
const CancelShape =z.object({ cancelRequested: z.boolean() });
const RegisteredShape = z.object({ registered: z.literal(true) });

export function createApiClient(o: ApiClientOpts): ApiClient & RemediationApiMethods {
  const f = o.fetchImpl ?? fetch;
  const max = o.maxAttempts ?? 5;
  const base = o.baseDelayMs ?? 500;
  const root = o.baseUrl.replace(/\/+$/, '');

  /**
   * Retries with exponential backoff on network errors and 5xx only.
   * A retried POST may repeat after a lost response; the API validates transitions,
   * so a repeat shows up as a 4xx (conflict), which the caller can interpret.
   */
  async function call(method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs?: number): Promise<unknown> {
    const requestId = randomUUID();
    let lastErr = 'unknown';
    for (let attempt = 1; attempt <= max; attempt++) {
      try {
        const res = await f(`${root}${path}`, {
          method,
          headers: {
            'content-type': 'application/json',
            'x-worker-token': o.token,
            'x-request-id': requestId,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs ?? o.timeoutMs ?? 15_000),
        });
        if (res.ok) {
          const text = await res.text();
          return text ? (JSON.parse(text) as unknown) : null;
        }
        if (res.status >= 400 && res.status < 500) {
          log('api call rejected', { requestId, method, path, status: res.status });
          throw new ApiError(res.status, `API rejected ${method} ${path} with status ${res.status}`);
        }
        lastErr = `status ${res.status}`;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        lastErr = err instanceof Error ? err.name : 'network error';
      }
      log('api call failed, will retry', { requestId, method, path, attempt, reason: lastErr });
      if (attempt < max) await sleep(base * 2 ** (attempt - 1));
    }
    throw new Error(`API call ${method} ${path} failed after ${max} attempts (${lastErr}) [request ${requestId}]`);
  }

  const auditPath = (auditId: string) => `/v1/internal/audits/${encodeURIComponent(auditId)}`;

  return {
    async getRunSpec(auditId) {
      const raw = await call('GET', `${auditPath(auditId)}/run-spec`);
      return RunSpecShape.parse(raw) as WorkerRunSpec;
    },
    async setModuleStatus(auditId, moduleId, update) {
      const raw = await call('POST', `${auditPath(auditId)}/modules/${encodeURIComponent(moduleId)}/status`, update);
      return CancelShape.parse(raw);
    },
    async heartbeat(auditId, body) {
      const raw = await call('POST', `${auditPath(auditId)}/heartbeat`, body);
      return CancelShape.parse(raw);
    },
    async finish(auditId, body) {
      await call('POST', `${auditPath(auditId)}/finish`, body);
    },
    async postDetectResult(body) {
      await call('POST', '/v1/internal/detect/result', body);
    },
    async postFindings(auditId, body) {
      // The request timeout is raised by the caller's client options if needed; bodies are capped at 5000 findings.
      const raw = await call('POST', `${auditPath(auditId)}/findings`, body);
      return InsertedShape.parse(raw);
    },
    async postDependencies(auditId, body) {
      // Up to 20000 packages (about 15 MB of JSON): give this call more time than the 15 s default of small calls.
      const raw = await call('POST', `${auditPath(auditId)}/dependencies`, body, Math.max(o.timeoutMs ?? 15_000, 60_000));
      return InsertedShape.parse(raw);
    },
    async postArtifact(auditId, body) {
      const raw = await call('POST', `${auditPath(auditId)}/artifacts`, body);
      return RegisteredShape.parse(raw);
    },
    async postArchitecture(auditId, body) {
      // Response body is not used. Large graphs: longer timeout.
      await call('POST', `${auditPath(auditId)}/architecture`, body, Math.max(o.timeoutMs ?? 15_000, 60_000));
    },
    async postQuality(auditId, body) {
      await call('POST', `${auditPath(auditId)}/quality`, body, Math.max(o.timeoutMs ?? 15_000, 30_000));
    },
    async postApiInventory(auditId, body) {
      // The response body ({ received, inserted }) is not used.
      await call('POST', `${auditPath(auditId)}/api-inventory`, body, Math.max(o.timeoutMs ?? 15_000, 60_000));
    },
    async postDbSchema(auditId, body) {
      await call('POST', `${auditPath(auditId)}/db-schema`, body, Math.max(o.timeoutMs ?? 15_000, 60_000));
    },
    async postAdvisory(auditId, body) {
      await call('POST', `${auditPath(auditId)}/advisory`, body, Math.max(o.timeoutMs ?? 15_000, 60_000));
    },
    async getJob(patchId) {
      return (await call('GET', `/v1/internal/remediation/patches/${encodeURIComponent(patchId)}/job`)) as VerifyFixJobSpec;
    },
    async postVerification(patchId, body) {
      await call('POST', `/v1/internal/remediation/patches/${encodeURIComponent(patchId)}/verification`, body, Math.max(o.timeoutMs ?? 15_000, 30_000));
    },
  };
}

/** Compatibility aliases for the Phase 2 runners (previously in api-client.phase2*.ts, now merged into ApiClient). */
export type Phase2ApiMethods = Pick<ApiClient, 'postArchitecture' | 'postQuality'>;
export type Phase2CApiMethods = Pick<ApiClient, 'postApiInventory' | 'postDbSchema'>;
