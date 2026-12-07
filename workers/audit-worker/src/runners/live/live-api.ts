import { randomUUID } from 'node:crypto';
import type {
  LiveAuditPlanResponse,
  LiveAuthorizeRequest,
  LiveAuthorizeResponse,
  LiveFinishRequest,
  LiveHeartbeatRequest,
  LiveHeartbeatResponse,
  LiveResultIngest,
} from '@audit/shared';

/**
 * Worker -> API calls of the live runners, with the worker token of scope 'live' (org and audit come from the TOKEN).
 * The audit-worker's job-scoped ApiClient carries the 'audit' scope, which cannot call these routes, so the live
 * runners have their own small client.
 *
 * Routes of 5a (authorize / heartbeat / finish) are named in integration/5a-*.md; the paths below are the ones this
 * build assumes. TODO(confirm with 5a integration note): /v1/internal/live/{authorize,heartbeat,finish}.
 * Routes of 5b (plan / results) are defined by apps/api/src/live-results.
 *
 * Retry policy: authorize is NEVER retried (a retry after a lost answer could create a second lease; a lost answer
 * simply means "no run", which is the safe direction). The idempotent calls (results, finish) retry on network
 * errors and 5xx only.
 */
export interface LiveApi {
  getPlan(auditId: string): Promise<LiveAuditPlanResponse>;
  authorize(body: LiveAuthorizeRequest): Promise<LiveAuthorizeResponse>;
  heartbeat(body: LiveHeartbeatRequest): Promise<LiveHeartbeatResponse>;
  finish(body: LiveFinishRequest): Promise<void>;
  /** `downgraded: true` = the API re-ran the guard and refused/killed the result: no findings may be posted. */
  postResult(body: LiveResultIngest): Promise<{ downgraded: boolean } | void>;
}

export class LiveApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'LiveApiError';
  }
}

export interface LiveApiOpts {
  baseUrl: string;
  /** Worker token with scope 'live'. Sent as x-worker-token; never logged. */
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Test seam: no real waiting. */
  sleepImpl?: (ms: number) => Promise<void>;
}

export function createLiveApi(o: LiveApiOpts): LiveApi {
  const f = o.fetchImpl ?? fetch;
  const root = o.baseUrl.replace(/\/+$/, '');
  const sleep = o.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function call(method: 'GET' | 'POST', path: string, body: unknown, attempts: number): Promise<unknown> {
    const requestId = randomUUID();
    let last = 'unknown';
    for (let i = 1; i <= attempts; i++) {
      try {
        const res = await f(`${root}${path}`, {
          method,
          headers: { 'content-type': 'application/json', 'x-worker-token': o.token, 'x-request-id': requestId },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
        });
        if (res.status >= 500) {
          last = `status ${res.status}`;
        } else if (!res.ok) {
          // 4xx is final: a bad token, a refused lease or a validation error will not improve on retry.
          throw new LiveApiError(res.status, `live api ${path} answered ${res.status}`);
        } else {
          const text = await res.text();
          return text.length > 0 ? JSON.parse(text) : undefined;
        }
      } catch (e) {
        if (e instanceof LiveApiError) throw e;
        last = e instanceof Error ? e.name : 'error';
      }
      if (i < attempts) await sleep(300 * 2 ** (i - 1));
    }
    throw new LiveApiError(0, `live api ${path} failed: ${last}`);
  }

  return {
    async getPlan(auditId) {
      const r = (await call('GET', `/v1/internal/live-results/audits/${encodeURIComponent(auditId)}/plan`, undefined, 3)) as
        | { targetId?: unknown }
        | undefined;
      return { targetId: typeof r?.targetId === 'string' ? r.targetId : null };
    },
    async authorize(body) {
      const r = (await call('POST', '/v1/internal/live/authorize', body, 1)) as LiveAuthorizeResponse | undefined;
      // Anything that is not a well-formed 'allow' is treated as a refusal. Fail closed.
      if (r && r.decision === 'allow' && typeof r.leaseId === 'string' && typeof r.pinnedIp === 'string') return r;
      return { decision: 'refuse', reason: r && r.decision === 'refuse' ? r.reason : 'feature_disabled' };
    },
    async heartbeat(body) {
      // Single attempt: the runner's own miss counter decides when silence means stop.
      const r = (await call('POST', '/v1/internal/live/heartbeat', body, 1)) as LiveHeartbeatResponse | undefined;
      return { stop: r?.stop !== false, reason: r?.reason }; // missing/odd answer = stop
    },
    async finish(body) {
      await call('POST', '/v1/internal/live/finish', body, 3);
    },
    async postResult(body) {
      const r = (await call('POST', '/v1/internal/live-results', body, 3)) as { downgraded?: unknown } | undefined;
      // Missing/odd answer = treat as downgraded (fail closed: findings are only posted when the API kept the result).
      return { downgraded: r?.downgraded !== false };
    },
  };
}
