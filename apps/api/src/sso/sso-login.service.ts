import { timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { amrShowsMfa, domainAllowed, safeReturnTo, SSO_STATE_TTL_SECONDS } from '@audit/shared';
import type { SsoFailureCode } from '@audit/shared';
import { AuthService, RequestMeta, SessionResult } from '../auth/auth.service';
import { signChallenge } from '../auth/mfa/challenge';
import { parseMasterKey } from '../auth/mfa/crypto';
import { DbService } from '../db/db.service';
import { emailFromClaims, verifyIdToken } from './jwt-verify';
import type { IdTokenClaims } from './jwt-verify';
import { MfaEnforcementService } from './mfa-enforcement.service';
import { OidcClient } from './oidc-client';
import { hashState, looksLikeState, randomUrlToken } from './pkce';
import { RateWindow } from './rate-window';
import { openClientSecret, openLoginSecrets, sealLoginSecrets } from './sso-crypto';
import { redirectUri, ssoKey } from './sso-env';
import { SsoError } from './sso-error';

type LoginConfigRow = {
  issuer: string;
  client_id: string;
  client_secret_enc: Buffer;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_auth_method: 'client_secret_basic' | 'client_secret_post';
  allowed_domains: string[];
  jit_enabled: boolean;
  accept_idp_mfa: boolean;
  enabled: boolean;
};

/** `binding` goes into an HttpOnly cookie set by the controller; the callback must send it back. */
export type StartResult = { redirectUrl: string; binding: string };

export type CallbackOutcome =
  | { kind: 'session'; session: SessionResult; returnTo: string; graceEndsAt: Date | null }
  | { kind: 'mfa_challenge'; challenge: string; returnTo: string }
  | { kind: 'mfa_enrol'; enrolToken: string; returnTo: string }
  | { kind: 'verified'; returnTo: string };

/** Error message raised by the sso_* SQL functions -> failure code. Anything else is a server error. */
const DB_FAILURES: Record<string, SsoFailureCode> = {
  sso_not_available: 'sso_not_available',
  id_token_invalid: 'id_token_invalid',
  email_missing: 'email_missing',
  email_not_verified: 'email_not_verified',
  domain_not_allowed: 'domain_not_allowed',
  account_exists_elsewhere: 'account_exists_elsewhere',
  jit_disabled: 'jit_disabled',
  not_a_member: 'jit_disabled', // removed member: same answer, no auto re-add
  user_disabled: 'user_disabled',
  verify_user_mismatch: 'verify_user_mismatch',
};

const SAFE_VERIFY_RETURN = '/settings/security';

/**
 * OIDC authorization-code + PKCE login.
 *
 *  start    : org looked up by slug; state, nonce and PKCE verifier generated; verifier+nonce stored ENCRYPTED against
 *             SHA-256(state) with a 10 minute expiry; browser is redirected to the IdP's (save-time validated) endpoint.
 *  callback : state consumed atomically (single use, replay impossible); code exchanged server-side with the client
 *             secret + verifier; ID token verified (signature via the org's JWKS, iss, aud, azp, exp, nonce, verified
 *             email); email domain checked against the allowlist; identity decision made in ONE SQL function that
 *             repeats the checks; then the org's two-factor policy decides session / challenge / enrol-first.
 *
 * Failure handling: every failure becomes an SsoError with a stable code. The browser is only ever told the code. The
 * IdP's own error text, tokens and codes are never logged or stored. After the state is consumed the org is known, so
 * the failure is written to the org's activity log (reason code only).
 */
@Injectable()
export class SsoLoginService {
  private readonly logger = new Logger(SsoLoginService.name);
  private readonly startWindow = new RateWindow(20, 60_000);
  private readonly callbackWindow = new RateWindow(30, 60_000);
  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
    private readonly oidc: OidcClient,
    private readonly auth: AuthService,
    private readonly enforcement: MfaEnforcementService,
  ) {}

  // ------------------------------------------------------------------ leg 1: start

  /** Public. Returns the IdP URL to redirect the browser to. Unknown and not-enabled orgs answer identically. */
  async start(q: { orgSlug: string; returnTo?: string }, meta: RequestMeta): Promise<StartResult> {
    this.startWindow.hit(meta.ip ?? 'unknown', this.now());
    const orgId = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{ org_id: string }>('SELECT org_id FROM sso_org_by_slug($1::text)', [q.orgSlug]);
      return res.rows[0]?.org_id;
    });
    if (!orgId) throw new SsoError('sso_not_available');
    return this.begin(orgId, 'login', null, safeReturnTo(q.returnTo));
  }

  /** Owner's test sign-in (needs a session; the controller passes the caller). The config may still be disabled. */
  async startVerification(user: { orgId: string; userId: string }, meta: RequestMeta): Promise<StartResult> {
    this.startWindow.hit(meta.ip ?? 'unknown', this.now());
    return this.begin(user.orgId, 'verify', user.userId, SAFE_VERIFY_RETURN);
  }

  private async begin(orgId: string, purpose: 'login' | 'verify', initiator: string | null, returnTo: string): Promise<StartResult> {
    const cfg = await this.loadConfig(orgId);
    if (!cfg || (purpose === 'login' && !cfg.enabled)) throw new SsoError('sso_not_available');

    const state = randomUrlToken();
    const nonce = randomUrlToken();
    const codeVerifier = randomUrlToken(); // 43 chars, within RFC 7636's 43..128
    const binding = randomUrlToken();
    const stateHash = hashState(state);
    const sealed = sealLoginSecrets(ssoKey(this.config), stateHash, { codeVerifier, nonce, binding });

    await this.db.withoutTenant(async (client) => {
      await client.query('SELECT sso_state_create($1::bytea, $2::uuid, $3::bytea, $4::text, $5::uuid, $6::text, $7::int)', [
        stateHash,
        orgId,
        sealed,
        purpose,
        initiator,
        returnTo,
        SSO_STATE_TTL_SECONDS,
      ]);
    });
    const redirectUrl = this.oidc.buildAuthorizationUrl({
      authorizationEndpoint: cfg.authorization_endpoint,
      clientId: cfg.client_id,
      redirectUri: redirectUri(this.config),
      state,
      nonce,
      codeVerifier,
    });
    return { redirectUrl, binding };
  }

  // ------------------------------------------------------------------ leg 2: callback

  /**
   * Public. Throws SsoError for every failure; the controller turns it into a redirect carrying only the code.
   * `query` values are untrusted: they are type- and shape-checked before use.
   */
  async handleCallback(
    query: { code?: unknown; state?: unknown; error?: unknown },
    bindingCookie: string | undefined,
    meta: RequestMeta,
  ): Promise<CallbackOutcome> {
    this.callbackWindow.hit(meta.ip ?? 'unknown', this.now());
    if (!looksLikeState(query.state)) throw new SsoError('state_invalid', 'shape');
    const stateHash = hashState(query.state);

    const row = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{
        org_id: string;
        secrets_enc: Buffer;
        purpose: 'login' | 'verify';
        initiator_user_id: string | null;
        return_to: string;
      }>('SELECT * FROM sso_state_consume($1::bytea)', [stateHash]);
      return res.rows[0];
    });
    if (!row) throw new SsoError('state_invalid', 'unknown_expired_or_used');

    try {
      return await this.completeCallback(query, bindingCookie, row, stateHash, meta);
    } catch (e) {
      const err = e instanceof SsoError ? e : new SsoError('server_error', 'unexpected');
      if (!(e instanceof SsoError)) this.logger.error(`SSO callback failed unexpectedly: ${(e as Error).name}`);
      await this.auditFailure(row.org_id, row.purpose, err.code);
      throw err;
    }
  }

  private async completeCallback(
    query: { code?: unknown; error?: unknown },
    bindingCookie: string | undefined,
    row: { org_id: string; secrets_enc: Buffer; purpose: 'login' | 'verify'; initiator_user_id: string | null; return_to: string },
    stateHash: Buffer,
    meta: RequestMeta,
  ): Promise<CallbackOutcome> {
    // The IdP refused or the user cancelled. Its description text is intentionally ignored.
    if (query.error !== undefined) throw new SsoError('idp_error');
    if (typeof query.code !== 'string' || query.code.length === 0 || query.code.length > 2048) {
      throw new SsoError('token_exchange_failed', 'no_code');
    }

    const cfg = await this.loadConfig(row.org_id);
    if (!cfg || (row.purpose === 'login' && !cfg.enabled)) throw new SsoError('sso_not_available');

    const master = ssoKey(this.config);
    const secrets = openLoginSecrets(master, stateHash, row.secrets_enc);
    // Browser binding (login-CSRF defence): the cookie set at start must match. Checked before the code is spent.
    if (!bindingCookie || !safeEqual(bindingCookie, secrets.binding)) throw new SsoError('state_invalid', 'binding');
    const { idToken } = await this.oidc.exchangeCode({
      tokenEndpoint: cfg.token_endpoint,
      clientId: cfg.client_id,
      clientSecret: openClientSecret(master, row.org_id, cfg.client_secret_enc),
      redirectUri: redirectUri(this.config),
      code: query.code,
      codeVerifier: secrets.codeVerifier,
      authMethod: cfg.token_auth_method,
    });

    const claims = await this.verify(idToken, cfg, secrets.nonce);
    const { email } = emailFromClaims(claims);
    if (!domainAllowed(email, cfg.allowed_domains)) throw new SsoError('domain_not_allowed');

    if (row.purpose === 'verify') {
      await this.callDb(async (client) => {
        await client.query('SELECT sso_link_for_verification($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::boolean)', [
          row.org_id,
          row.initiator_user_id,
          cfg.issuer,
          claims.sub,
          email,
          true,
        ]);
      });
      return { kind: 'verified', returnTo: SAFE_VERIFY_RETURN };
    }

    const login = await this.callDb(async (client) => {
      const res = await client.query<{ user_id: string; role: 'owner' | 'member'; mfa_enabled: boolean; jit_created: boolean }>(
        'SELECT * FROM sso_complete_login($1::uuid, $2::text, $3::text, $4::text, $5::boolean)',
        [row.org_id, cfg.issuer, claims.sub, email, true],
      );
      return res.rows[0];
    });
    if (!login) throw new SsoError('server_error', 'no_login_row');

    const idpMfa = cfg.accept_idp_mfa && amrShowsMfa(claims.amr);
    const d = await this.enforcement.decideForSso(login.user_id, row.org_id, idpMfa);
    const returnTo = safeReturnTo(row.return_to);

    switch (d.decision) {
      case 'challenge':
        // Existing two-factor step (POST /auth/mfa/login). Challenge goes to the browser in a URL FRAGMENT by the
        // controller, which is never sent to servers or logged by proxies.
        return {
          kind: 'mfa_challenge',
          challenge: signChallenge(parseMasterKey(this.config.get<string>('MFA_ENCRYPTION_KEY')), {
            userId: login.user_id,
            orgId: row.org_id,
            role: d.role,
          }),
          returnTo,
        };
      case 'enrol_required':
        return { kind: 'mfa_enrol', enrolToken: this.enforcement.enrolTokenFor(login.user_id, row.org_id, d.role, 'sso'), returnTo };
      case 'allow':
      case 'allow_in_grace': {
        const session = await this.auth.openSession(login.user_id, row.org_id, d.role, meta);
        return { kind: 'session', session, returnTo, graceEndsAt: d.decision === 'allow_in_grace' ? d.graceEndsAt : null };
      }
    }
  }

  /** Verifies the token; on an unknown kid refreshes the JWKS ONCE (key rotation) and retries. */
  private async verify(idToken: string, cfg: LoginConfigRow, nonce: string): Promise<IdTokenClaims> {
    const run = async (refresh: boolean) =>
      verifyIdToken(idToken, {
        jwks: await this.oidc.getJwks(cfg.jwks_uri, refresh),
        issuer: cfg.issuer,
        clientId: cfg.client_id,
        expectedNonce: nonce,
        now: this.now(),
      });
    try {
      return await run(false);
    } catch (e) {
      if (e instanceof SsoError && e.code === 'id_token_invalid' && e.detail === 'no_matching_key') return run(true);
      throw e;
    }
  }

  private async loadConfig(orgId: string): Promise<LoginConfigRow | undefined> {
    return this.db.withoutTenant(async (client) => {
      const res = await client.query<LoginConfigRow>('SELECT * FROM sso_login_config($1::uuid)', [orgId]);
      return res.rows[0];
    });
  }

  /** Runs a DB call and maps the sso_* functions' error messages to failure codes. */
  private async callDb<T>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
    try {
      return await this.db.withoutTenant(fn);
    } catch (e) {
      const msg = (e as { message?: string }).message ?? '';
      const code = DB_FAILURES[msg];
      if (code) throw new SsoError(code, 'db');
      throw e;
    }
  }

  private async auditFailure(orgId: string, purpose: 'login' | 'verify', code: SsoFailureCode): Promise<void> {
    try {
      await this.db.withoutTenant(async (client) => {
        await client.query('SELECT sso_audit($1::uuid, $2::text, $3::jsonb)', [
          orgId,
          purpose === 'verify' ? 'sso.verify_failed' : 'sso.login_failed',
          JSON.stringify({ reason: code }),
        ]);
      });
    } catch {
      // Never let a logging failure change the user-facing outcome.
    }
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
