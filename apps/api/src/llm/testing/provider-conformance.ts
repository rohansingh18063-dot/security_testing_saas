import { ProviderError } from '../llm.errors';
import type { HttpClient, LlmProvider, ProviderCompleteRequest } from '../llm.types';
import { FakeHttpClient } from './fixtures';
import type { ScriptedReply } from './fixtures';

/**
 * Provider conformance harness (docs/08 section 2.2: "adding a provider = implementing the interface + conformance tests").
 * WRITTEN, NOT RUN: it uses jest globals and a scripted HttpClient, so it needs no network. Every adapter (anthropic,
 * openai-compatible, self-hosted, and any future one) must pass the same cases. Before enabling a provider in production,
 * ALSO replay a few RECORDED real responses through the same cases (TODO(pin on first install): record fixtures once a key
 * exists; the scripted replies below are the author's reading of each vendor's documented format, not captured traffic).
 */
export interface ProviderFixture {
  name: string;
  make(http: HttpClient): LlmProvider;
  success(text: string, usage: { input: number; output: number }): ScriptedReply;
  refusal(): ScriptedReply;
  /** HTTP 200 with a body that is not a JSON object. */
  malformed(): ScriptedReply;
  /** HTTP 200 success reply that has NO token usage. */
  withoutUsage(text: string): ScriptedReply;
  /** True for adapters that may estimate usage when the server omits it (self-hosted only). */
  estimatesUsage: boolean;
  /** True for adapters that can run without an API key (self-hosted). */
  keyless: boolean;
}

const KEY = 'TEST-KEY-NOT-REAL-0000';
const LEAK = 'LEAK_MARKER_do_not_surface';

function req(over: Partial<ProviderCompleteRequest> = {}): ProviderCompleteRequest {
  return {
    model: 'model-x',
    system: 'SYSTEM_TEXT',
    messages: [{ role: 'user', content: 'USER_TEXT' }],
    maxOutputTokens: 256,
    apiKey: KEY,
    timeoutMs: 5_000,
    ...over,
  };
}

async function failure(p: LlmProvider, r: ProviderCompleteRequest = req()): Promise<ProviderError> {
  try {
    await p.complete(r);
  } catch (e) {
    expect(e).toBeInstanceOf(ProviderError);
    return e as ProviderError;
  }
  throw new Error('expected the provider to fail');
}

export function runProviderConformance(fx: ProviderFixture): void {
  describe(`provider conformance: ${fx.name}`, () => {
    it('maps a good reply to text and usage', async () => {
      const http = new FakeHttpClient([fx.success('hello', { input: 11, output: 7 })]);
      const out = await fx.make(http).complete(req());
      expect(out.text).toBe('hello');
      expect(out.usage).toEqual({ inputTokens: 11, outputTokens: 7 });
    });

    it('sends no tools, temperature 0, the system and messages, and the key only in headers', async () => {
      const http = new FakeHttpClient([fx.success('ok', { input: 1, output: 1 })]);
      await fx.make(http).complete(req());
      const sent = http.requests[0]!;
      expect(sent.method).toBe('POST');
      expect(sent.url.startsWith('http')).toBe(true);
      expect(sent.timeoutMs).toBe(5_000);
      const body = JSON.parse(sent.body) as Record<string, unknown>;
      for (const k of ['tools', 'functions', 'tool_choice', 'function_call']) expect(body).not.toHaveProperty(k);
      expect(body.temperature).toBe(0);
      expect(sent.body).toContain('SYSTEM_TEXT');
      expect(sent.body).toContain('USER_TEXT');
      expect(sent.body).not.toContain(KEY); // a key in the body would end up in provider logs and our debug copies
      expect(JSON.stringify(sent.headers)).toContain(KEY);
    });

    it('maps 429 to rate_limited (retryable) and honours Retry-After seconds', async () => {
      const http = new FakeHttpClient([{ status: 429, headers: { 'retry-after': '2' }, body: LEAK }]);
      const e = await failure(fx.make(http));
      expect(e.kind).toBe('rate_limited');
      expect(e.retryable).toBe(true);
      expect(e.retryAfterMs).toBe(2_000);
    });

    it('maps 5xx to server (retryable)', async () => {
      for (const status of [500, 502, 503]) {
        const e = await failure(fx.make(new FakeHttpClient([{ status, body: LEAK }])));
        expect(e.kind).toBe('server');
        expect(e.retryable).toBe(true);
      }
    });

    it('maps 401 and 403 to auth (not retryable)', async () => {
      for (const status of [401, 403]) {
        const e = await failure(fx.make(new FakeHttpClient([{ status, body: LEAK }])));
        expect(e.kind).toBe('auth');
        expect(e.retryable).toBe(false);
      }
    });

    it('maps 400 to bad_request (not retryable)', async () => {
      const e = await failure(fx.make(new FakeHttpClient([{ status: 400, body: LEAK }])));
      expect(e.kind).toBe('bad_request');
      expect(e.retryable).toBe(false);
    });

    it('maps a transport failure to timeout (retryable)', async () => {
      const e = await failure(fx.make(new FakeHttpClient([{ throws: true }])));
      expect(e.kind).toBe('timeout');
      expect(e.retryable).toBe(true);
    });

    it('maps a refusal or empty answer to refused (not retryable)', async () => {
      const e = await failure(fx.make(new FakeHttpClient([fx.refusal()])));
      expect(e.kind).toBe('refused');
      expect(e.retryable).toBe(false);
    });

    it('maps an unparsable 200 body to bad_response', async () => {
      const e = await failure(fx.make(new FakeHttpClient([fx.malformed()])));
      expect(e.kind).toBe('bad_response');
    });

    it(fx.estimatesUsage ? 'estimates usage when the server omits it' : 'rejects a reply that has no usage (cannot be metered)', async () => {
      const http = new FakeHttpClient([fx.withoutUsage('some answer text')]);
      if (fx.estimatesUsage) {
        const out = await fx.make(http).complete(req());
        expect(out.usage.inputTokens).toBeGreaterThan(0);
        expect(out.usage.outputTokens).toBeGreaterThan(0);
      } else {
        const e = await failure(fx.make(http));
        expect(e.kind).toBe('bad_response');
      }
    });

    it('never puts the API key or a response body into an error message', async () => {
      const cases: ScriptedReply[] = [
        { status: 500, body: `${LEAK} ${KEY}` },
        { status: 401, body: `${LEAK} ${KEY}` },
        { status: 200, body: `${LEAK} ${KEY}` },
        { throws: true },
      ];
      for (const c of cases) {
        const e = await failure(fx.make(new FakeHttpClient([c])));
        expect(e.message).not.toContain(KEY);
        expect(e.message).not.toContain(LEAK);
      }
    });

    if (!fx.keyless) {
      it('refuses to call without a key (auth) and makes no request', async () => {
        const http = new FakeHttpClient([fx.success('x', { input: 1, output: 1 })]);
        const e = await failure(fx.make(http), req({ apiKey: null }));
        expect(e.kind).toBe('auth');
        expect(http.requests).toHaveLength(0);
      });
    } else {
      it('works without a key and then sends no auth header', async () => {
        const http = new FakeHttpClient([fx.success('x', { input: 1, output: 1 })]);
        await fx.make(http).complete(req({ apiKey: null }));
        expect(Object.keys(http.requests[0]!.headers).map((h) => h.toLowerCase())).not.toContain('authorization');
      });
    }
  });
}
