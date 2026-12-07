import type { SandboxResultRequest } from '@audit/shared';
import type { ClaimedRun } from './run-plan.js';

/** Result of claim(): either a run to execute or a refusal (gate closed / already claimed). */
export type ClaimResult = { kind: 'claimed'; run: ClaimedRun } | { kind: 'refused'; status: number };

/**
 * Calls /v1/internal/sandbox/* with the run-bound worker token (header x-worker-token, scope 'sandbox').
 * Bodies are never logged. A 403 on claim means the API gate is closed: the worker executes NOTHING.
 */
export class SandboxApiClient {
  constructor(private readonly baseUrl: string, private readonly fetchFn: typeof fetch = fetch) {}

  private async post(path: string, token: string, body?: unknown): Promise<Response> {
    return this.fetchFn(`${this.baseUrl}/v1/internal/sandbox/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-worker-token': token },
      body: JSON.stringify(body ?? {}),
    });
  }

  async claim(runId: string, token: string): Promise<ClaimResult> {
    const res = await this.post(`runs/${runId}/claim`, token);
    if (!res.ok) return { kind: 'refused', status: res.status };
    return { kind: 'claimed', run: (await res.json()) as ClaimedRun };
  }

  async submitResult(runId: string, token: string, result: SandboxResultRequest): Promise<void> {
    const res = await this.post(`runs/${runId}/result`, token, result);
    if (!res.ok) throw new Error(`result rejected: HTTP ${res.status}`);
  }

  async reportError(runId: string, token: string, reason: string): Promise<void> {
    await this.post(`runs/${runId}/error`, token, { reason }).catch(() => undefined);
  }
}
