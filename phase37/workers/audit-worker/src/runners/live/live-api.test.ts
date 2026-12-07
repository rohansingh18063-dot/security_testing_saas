import { describe, expect, it, vi } from 'vitest';
import { createLiveApi } from './live-api.js';

// Written (not run).
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const mk = (fetchImpl: typeof fetch) => createLiveApi({ baseUrl: 'http://api.test/', token: 'FAKE-TOKEN-NOT-REAL', fetchImpl, sleepImpl: async () => undefined });

describe('createLiveApi fails closed', () => {
  it('authorize: a malformed or missing allow becomes a refusal', async () => {
    expect(await mk(vi.fn(async () => json(200, { decision: 'allow' }))).authorize({} as never)).toMatchObject({ decision: 'refuse' });
    expect(await mk(vi.fn(async () => json(200, { weird: true }))).authorize({} as never)).toMatchObject({ decision: 'refuse' });
  });

  it('authorize is never retried, and a 5xx is an error (no lease assumed)', async () => {
    const f = vi.fn(async () => json(503, {}));
    await expect(mk(f as unknown as typeof fetch).authorize({} as never)).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('heartbeat: an odd answer means stop; an explicit stop:false continues', async () => {
    expect((await mk(vi.fn(async () => json(200, {}))).heartbeat({} as never)).stop).toBe(true);
    expect((await mk(vi.fn(async () => json(200, { stop: false }))).heartbeat({} as never)).stop).toBe(false);
  });

  it('results are retried on 5xx but a 4xx is final', async () => {
    const f = vi.fn().mockResolvedValueOnce(json(502, {})).mockResolvedValueOnce(json(200, {}));
    await mk(f as unknown as typeof fetch).postResult({} as never);
    expect(f).toHaveBeenCalledTimes(2);
    const g = vi.fn(async () => json(403, {}));
    await expect(mk(g as unknown as typeof fetch).postResult({} as never)).rejects.toThrow();
    expect(g).toHaveBeenCalledTimes(1);
  });

  it('sends the token only in the x-worker-token header', async () => {
    const f = vi.fn(async () => json(200, { targetId: null }));
    await mk(f as unknown as typeof fetch).getPlan('11111111-1111-4111-8111-111111111111');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain('FAKE-TOKEN');
    expect((init.headers as Record<string, string>)['x-worker-token']).toBe('FAKE-TOKEN-NOT-REAL');
  });
});
