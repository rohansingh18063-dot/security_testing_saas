import { ProviderError } from '../llm.errors';
import type { ApiKeyResolver, HttpClient, HttpRequest, HttpResponse } from '../llm.types';

/**
 * Default HttpClient: refuses every call. This module ships with NO network implementation on purpose (nothing was allowed
 * to call a provider while building). The integrator replaces the LLM_HTTP_CLIENT provider with a real client that:
 *  - enforces the per-request timeout and aborts the socket,
 *  - never follows redirects,
 *  - restricts egress to the configured provider hosts (and, for self_hosted, to that provider's own endpoint),
 *  - never logs request headers or bodies.
 * TODO(pin on first install): pick the HTTP library (undici/fetch) and version.
 */
export class UnwiredHttpClient implements HttpClient {
  request(_req: HttpRequest): Promise<HttpResponse> {
    return Promise.reject(new ProviderError('not_wired', 'http-client'));
  }
}

/**
 * Default key resolver. Operator keys come from environment variables NAMED in config. BYOK keys need a secret manager,
 * which is not wired here: byokKey() always returns null, so the BYOK tier fails closed (policy_blocked path) until the
 * integrator supplies a resolver.
 */
export class EnvApiKeyResolver implements ApiKeyResolver {
  operatorKey(envName: string): string | null {
    const v = process.env[envName];
    return v && v.trim() !== '' ? v : null;
  }
  async byokKey(_orgId: string, _ref: string): Promise<string | null> {
    return null; // TODO(pin on first install): wire the secret manager (docs/11).
  }
}
