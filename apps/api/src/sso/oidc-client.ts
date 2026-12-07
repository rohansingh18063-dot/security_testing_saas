import { Inject, Injectable } from '@nestjs/common';
import { ID_TOKEN_ALGS, OIDC_SCOPES } from '@audit/shared';
import { SSO_HTTP_CLIENT, SsoHttpClient, SsoHttpError } from './http-client';
import type { Jwks } from './jwt-verify';
import { s256Challenge } from './pkce';
import { SsoError } from './sso-error';
import { assertSafeIdpUrl, UnsafeUrlError } from './url-safety';

export type DiscoveredEndpoints = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** 'basic' unless the IdP only advertises post. */
  tokenAuthMethod: 'client_secret_basic' | 'client_secret_post';
};

const JWKS_TTL_MS = 5 * 60 * 1000;

/**
 * Talks to the org's IdP through the injected SsoHttpClient (no network in tests). Every endpoint URL is
 * validated with assertSafeIdpUrl before it is ever requested; the endpoints used at login come from the
 * discovery document read (and validated) when the owner SAVED the configuration.
 */
@Injectable()
export class OidcClient {
  private readonly jwksCache = new Map<string, { at: number; jwks: Jwks }>();
  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(@Inject(SSO_HTTP_CLIENT) private readonly http: SsoHttpClient) {}

  /** Reads {issuer}/.well-known/openid-configuration. Used at save time only. */
  async discover(issuer: string): Promise<DiscoveredEndpoints> {
    try {
      assertSafeIdpUrl(issuer);
    } catch (e) {
      throw new SsoError('discovery_failed', e instanceof UnsafeUrlError ? e.reason : 'bad_issuer');
    }
    // OIDC Discovery: append the well-known path to the issuer WITHOUT dropping a path component.
    const url = `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
    const doc = await this.getJson(url, 'discovery_failed');
    // The document must name the very issuer we asked about (mix-up / impersonation defence).
    if (doc.issuer !== issuer) throw new SsoError('discovery_failed', 'issuer_mismatch');

    const auth = this.safeEndpoint(doc.authorization_endpoint);
    const token = this.safeEndpoint(doc.token_endpoint);
    const jwks = this.safeEndpoint(doc.jwks_uri);

    const algs = doc.id_token_signing_alg_values_supported;
    if (Array.isArray(algs) && !algs.some((a) => (ID_TOKEN_ALGS as readonly unknown[]).includes(a))) {
      throw new SsoError('discovery_failed', 'no_supported_alg');
    }
    const methods = doc.code_challenge_methods_supported;
    if (Array.isArray(methods) && !methods.includes('S256')) throw new SsoError('discovery_failed', 'no_pkce_s256');
    const authMethods = doc.token_endpoint_auth_methods_supported;
    const tokenAuthMethod =
      Array.isArray(authMethods) && !authMethods.includes('client_secret_basic') && authMethods.includes('client_secret_post')
        ? 'client_secret_post'
        : 'client_secret_basic';
    return { issuer, authorizationEndpoint: auth, tokenEndpoint: token, jwksUri: jwks, tokenAuthMethod };
  }

  private safeEndpoint(v: unknown): string {
    if (typeof v !== 'string') throw new SsoError('discovery_failed', 'missing_endpoint');
    try {
      assertSafeIdpUrl(v);
    } catch (e) {
      throw new SsoError('discovery_failed', e instanceof UnsafeUrlError ? e.reason : 'bad_endpoint');
    }
    return v;
  }

  /** Browser redirect target. response_type=code, PKCE S256, state and nonce bound by the caller. */
  buildAuthorizationUrl(p: {
    authorizationEndpoint: string;
    clientId: string;
    redirectUri: string;
    state: string;
    nonce: string;
    codeVerifier: string;
  }): string {
    const u = new URL(p.authorizationEndpoint);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', p.clientId);
    u.searchParams.set('redirect_uri', p.redirectUri);
    u.searchParams.set('scope', OIDC_SCOPES);
    u.searchParams.set('state', p.state);
    u.searchParams.set('nonce', p.nonce);
    u.searchParams.set('code_challenge', s256Challenge(p.codeVerifier));
    u.searchParams.set('code_challenge_method', 'S256');
    return u.toString();
  }

  /**
   * Authorization-code exchange. Only `id_token` is read from the response; the access and refresh tokens are
   * never stored, logged or used (we do not call userinfo: the verified ID token is the identity assertion).
   */
  async exchangeCode(p: {
    tokenEndpoint: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    code: string;
    codeVerifier: string;
    authMethod?: 'client_secret_basic' | 'client_secret_post';
  }): Promise<{ idToken: string }> {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: p.code,
      redirect_uri: p.redirectUri,
      code_verifier: p.codeVerifier,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (p.authMethod === 'client_secret_post') {
      form.set('client_id', p.clientId);
      form.set('client_secret', p.clientSecret);
    } else {
      // RFC 6749 2.3.1: id and secret are form-urlencoded THEN base64'd.
      const cred = `${encodeURIComponent(p.clientId)}:${encodeURIComponent(p.clientSecret)}`;
      headers.Authorization = `Basic ${Buffer.from(cred, 'utf8').toString('base64')}`;
    }
    let res;
    try {
      res = await this.http.request({ method: 'POST', url: p.tokenEndpoint, headers, body: form.toString() });
    } catch (e) {
      throw new SsoError('token_exchange_failed', e instanceof SsoHttpError ? e.reason : 'network');
    }
    // Never include the response body in the error: it can echo the code or client details.
    if (res.status !== 200) throw new SsoError('token_exchange_failed', `status_${res.status}`);
    const json = this.parse(res.body, 'token_exchange_failed');
    if (typeof json.id_token !== 'string' || json.id_token.length === 0) throw new SsoError('token_exchange_failed', 'no_id_token');
    return { idToken: json.id_token };
  }

  /** JWKS with a 5 minute cache. `forceRefresh` once when a kid is unknown (key rotation). */
  async getJwks(jwksUri: string, forceRefresh = false): Promise<Jwks> {
    const hit = this.jwksCache.get(jwksUri);
    if (hit && !forceRefresh && this.now() - hit.at < JWKS_TTL_MS) return hit.jwks;
    const doc = await this.getJson(jwksUri, 'id_token_invalid');
    if (!Array.isArray(doc.keys)) throw new SsoError('id_token_invalid', 'jwks_shape');
    const jwks: Jwks = { keys: (doc.keys as unknown[]).filter((k): k is Record<string, unknown> => typeof k === 'object' && k !== null) };
    // Bound the cache so many orgs cannot grow memory without limit.
    if (this.jwksCache.size >= 500) this.jwksCache.delete(this.jwksCache.keys().next().value as string);
    this.jwksCache.set(jwksUri, { at: this.now(), jwks });
    return jwks;
  }

  private async getJson(url: string, code: 'discovery_failed' | 'id_token_invalid'): Promise<Record<string, unknown>> {
    let res;
    try {
      res = await this.http.request({ method: 'GET', url });
    } catch (e) {
      throw new SsoError(code, e instanceof SsoHttpError ? e.reason : 'network');
    }
    if (res.status !== 200) throw new SsoError(code, `status_${res.status}`);
    return this.parse(res.body, code);
  }

  private parse(body: string, code: 'discovery_failed' | 'id_token_invalid' | 'token_exchange_failed'): Record<string, unknown> {
    try {
      const v: unknown = JSON.parse(body);
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('shape');
      return v as Record<string, unknown>;
    } catch {
      throw new SsoError(code, 'bad_json');
    }
  }
}
