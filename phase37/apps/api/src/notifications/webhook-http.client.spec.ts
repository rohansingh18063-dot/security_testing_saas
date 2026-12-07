// Jest. Only the REFUSAL paths are exercised here: they must return before any socket is opened. The success path
// (connect-by-IP with SNI for the real hostname) needs a local TLS server and belongs in an integration test
// (TODO(pin on first install), see the class comment).
import * as https from 'node:https';
import { SafeHttpsWebhookClient } from './webhook-http.client';

jest.mock('node:https', () => ({ request: jest.fn() }));

const req = (url: string) => ({ url, headers: {}, body: '{}', timeoutMs: 1000 });
const v4 = (address: string) => ({ address, family: 4 as const });

describe('SafeHttpsWebhookClient refusals', () => {
  beforeEach(() => (https.request as unknown as jest.Mock).mockClear());

  it.each([
    'http://hooks.example.test/x',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://hooks.example.test:8443/x',
  ])('%s -> blocked, and no request is made', async (url) => {
    const client = new SafeHttpsWebhookClient(async () => [v4('93.184.216.34')]);
    await expect(client.post(req(url))).resolves.toEqual({ kind: 'blocked' });
    expect(https.request).not.toHaveBeenCalled();
  });

  it('a public name that RESOLVES to a private address is blocked (DNS rebinding), no request is made', async () => {
    const client = new SafeHttpsWebhookClient(async () => [v4('10.0.0.8')]);
    await expect(client.post(req('https://rebind.example.test/x'))).resolves.toEqual({ kind: 'blocked' });
    expect(https.request).not.toHaveBeenCalled();
  });

  it('an unresolvable name is blocked, not retried against a different resolver', async () => {
    const resolver = jest.fn(async () => {
      throw new Error('ENOTFOUND');
    });
    const client = new SafeHttpsWebhookClient(resolver);
    await expect(client.post(req('https://nx.example.test/x'))).resolves.toEqual({ kind: 'blocked' });
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(https.request).not.toHaveBeenCalled();
  });
});
