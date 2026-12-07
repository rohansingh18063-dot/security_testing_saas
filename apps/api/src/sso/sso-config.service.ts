import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SSO_FAILURES } from '@audit/shared';
import type { SsoConfigDto, SsoConfigInput } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { writeAudit } from '../rbac/audit-writer';
import { OidcClient, type DiscoveredEndpoints } from './oidc-client';
import { redirectUri, ssoKey } from './sso-env';
import { sealClientSecret } from './sso-crypto';
import { SsoError } from './sso-error';

type Actor = Pick<AuthUser, 'orgId' | 'userId'>;

type ConfigRow = {
  issuer: string;
  client_id: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  allowed_domains: string[];
  jit_enabled: boolean;
  accept_idp_mfa: boolean;
  enabled: boolean;
  enforce_sso: boolean;
  verified_at: Date | null;
  updated_at: Date;
};

const COLUMNS = `issuer, client_id, authorization_endpoint, token_endpoint, jwks_uri, allowed_domains,
  jit_enabled, accept_idp_mfa, enabled, enforce_sso, verified_at, updated_at`;

/**
 * Per-organisation OIDC configuration. The client secret is WRITE-ONLY: it is encrypted (AES-256-GCM, AAD = org id)
 * before it reaches the database, is never returned, never logged and never put in an audit row (the audit writer
 * also drops secret-looking keys). Callers are already behind PermissionGuard('sso.manage').
 */
@Injectable()
export class SsoConfigService {
  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
    private readonly oidc: OidcClient,
  ) {}

  async get(user: Actor): Promise<SsoConfigDto> {
    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<ConfigRow>(`SELECT ${COLUMNS} FROM org_sso_config WHERE org_id = $1::uuid`, [user.orgId]);
      return res.rows[0];
    });
    return this.toDto(row);
  }

  /**
   * Create or replace the configuration. Discovery (network) happens BEFORE the transaction so no database
   * connection is held during an HTTP call. Any change to issuer, client id, client secret or endpoints clears the
   * "verified by a real sign-in" mark and switches enforcement off.
   */
  async save(user: Actor, input: SsoConfigInput, ip?: string): Promise<SsoConfigDto> {
    const master = ssoKey(this.config);
    let endpoints: DiscoveredEndpoints;
    try {
      endpoints = await this.oidc.discover(input.issuer);
    } catch (e) {
      if (e instanceof SsoError) throw new BadRequestException({ message: SSO_FAILURES[e.code], code: e.code });
      throw e;
    }

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const prev = (
        await client.query<ConfigRow>(`SELECT ${COLUMNS} FROM org_sso_config WHERE org_id = $1::uuid FOR UPDATE`, [user.orgId])
      ).rows[0];

      const identityChanged =
        !prev ||
        prev.issuer !== input.issuer ||
        prev.client_id !== input.clientId ||
        prev.authorization_endpoint !== endpoints.authorizationEndpoint ||
        prev.token_endpoint !== endpoints.tokenEndpoint ||
        prev.jwks_uri !== endpoints.jwksUri;
      if (input.clientSecret === undefined && identityChanged) {
        // Keeping a stored secret is only safe when it still belongs to the same issuer + client.
        throw new BadRequestException({ message: 'Enter the client secret for this identity provider.', code: 'client_secret_required' });
      }
      const credentialsChanged = identityChanged || input.clientSecret !== undefined;
      const verifiedKept = Boolean(prev?.verified_at) && !credentialsChanged;
      // Enforcement survives an edit only if it was on, the verification still stands and SSO stays enabled.
      const enforce = Boolean(prev?.enforce_sso) && verifiedKept && input.enabled;

      if (input.clientSecret !== undefined) {
        await client.query(
          `INSERT INTO org_sso_config
             (org_id, issuer, client_id, client_secret_enc, authorization_endpoint, token_endpoint, jwks_uri,
              token_auth_method, allowed_domains, jit_enabled, accept_idp_mfa, enabled, enforce_sso,
              verified_at, verified_by, updated_by)
           VALUES ($1::uuid, $2, $3, $4::bytea, $5, $6, $7, $8, $9::text[], $10, $11, $12, false, NULL, NULL, $13::uuid)
           ON CONFLICT (org_id) DO UPDATE SET
             issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id, client_secret_enc = EXCLUDED.client_secret_enc,
             authorization_endpoint = EXCLUDED.authorization_endpoint, token_endpoint = EXCLUDED.token_endpoint,
             jwks_uri = EXCLUDED.jwks_uri, token_auth_method = EXCLUDED.token_auth_method,
             allowed_domains = EXCLUDED.allowed_domains, jit_enabled = EXCLUDED.jit_enabled,
             accept_idp_mfa = EXCLUDED.accept_idp_mfa, enabled = EXCLUDED.enabled,
             enforce_sso = false, verified_at = NULL, verified_by = NULL, updated_by = EXCLUDED.updated_by`,
          [
            user.orgId,
            input.issuer,
            input.clientId,
            sealClientSecret(master, user.orgId, input.clientSecret),
            endpoints.authorizationEndpoint,
            endpoints.tokenEndpoint,
            endpoints.jwksUri,
            endpoints.tokenAuthMethod,
            input.allowedDomains,
            input.jitEnabled,
            input.acceptIdpMfa,
            input.enabled,
            user.userId,
          ],
        );
      } else {
        // Same issuer + client (checked above): the stored secret stays, verification state is preserved.
        await client.query(
          `UPDATE org_sso_config
              SET allowed_domains = $2::text[], jit_enabled = $3, accept_idp_mfa = $4, enabled = $5,
                  enforce_sso = $6, updated_by = $7::uuid
            WHERE org_id = $1::uuid`,
          [user.orgId, input.allowedDomains, input.jitEnabled, input.acceptIdpMfa, input.enabled, enforce, user.userId],
        );
      }

      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'sso.config_updated',
        resourceType: 'sso',
        ip,
        metadata: {
          issuer: input.issuer,
          clientId: input.clientId,
          allowedDomains: input.allowedDomains,
          jitEnabled: input.jitEnabled,
          acceptIdpMfa: input.acceptIdpMfa,
          enabled: input.enabled,
          // Names/booleans only: the value of the secret never reaches this row.
          credentialsChanged,
          enforcementCleared: !!prev?.enforce_sso && !enforce,
        },
      });

      const row = (await client.query<ConfigRow>(`SELECT ${COLUMNS} FROM org_sso_config WHERE org_id = $1::uuid`, [user.orgId])).rows[0];
      return this.toDto(row);
    });
  }

  /**
   * Turns password sign-in off (or back on) for the whole organisation. Owner only (checked against the LIVE
   * membership in the transaction, in addition to the route permission). Enabling needs a recorded test sign-in:
   * the schema CHECK org_sso_enforce_needs_verified is the backstop for this rule.
   */
  async setEnforce(user: Actor, enforce: boolean, ip?: string): Promise<SsoConfigDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const who = await client.query<{ role: string }>(
        'SELECT role FROM org_members WHERE org_id = $1::uuid AND user_id = $2::uuid',
        [user.orgId, user.userId],
      );
      if (who.rows[0]?.role !== 'owner') throw new ForbiddenException({ message: 'Only an owner can change this.', code: 'owner_required' });

      const row = (
        await client.query<ConfigRow>(`SELECT ${COLUMNS} FROM org_sso_config WHERE org_id = $1::uuid FOR UPDATE`, [user.orgId])
      ).rows[0];
      if (!row) throw new BadRequestException({ message: SSO_FAILURES.sso_not_available, code: 'sso_not_available' });
      if (enforce && (!row.enabled || !row.verified_at)) {
        throw new ConflictException({
          message: 'Complete a test sign-in with your identity provider first, so you cannot lock yourself out.',
          code: 'verify_first',
        });
      }
      await client.query('UPDATE org_sso_config SET enforce_sso = $2, updated_by = $3::uuid WHERE org_id = $1::uuid', [
        user.orgId,
        enforce,
        user.userId,
      ]);
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: enforce ? 'sso.enforced' : 'sso.enforcement_removed',
        resourceType: 'sso',
        ip,
        metadata: { enforce },
      });
      const out = (await client.query<ConfigRow>(`SELECT ${COLUMNS} FROM org_sso_config WHERE org_id = $1::uuid`, [user.orgId])).rows[0];
      return this.toDto(out);
    });
  }

  /** Removes the configuration (and with it enforcement). Linked identities are kept so a later re-setup keeps accounts. */
  async remove(user: Actor, ip?: string): Promise<void> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query('DELETE FROM org_sso_config WHERE org_id = $1::uuid', [user.orgId]);
      if (res.rowCount === 0) return;
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'sso.config_removed',
        resourceType: 'sso',
        ip,
      });
    });
  }

  private toDto(row: ConfigRow | undefined): SsoConfigDto {
    // A missing API_PUBLIC_URL must not turn a read into a 500; say plainly that it is not set.
    let redirect: string;
    try {
      redirect = redirectUri(this.config);
    } catch {
      redirect = '(not available: API_PUBLIC_URL is not set on the server)';
    }
    if (!row) {
      return {
        configured: false,
        enabled: false,
        issuer: null,
        clientId: null,
        hasClientSecret: false,
        allowedDomains: [],
        jitEnabled: true,
        acceptIdpMfa: false,
        enforceSso: false,
        verifiedAt: null,
        redirectUri: redirect,
        updatedAt: null,
      };
    }
    return {
      configured: true,
      enabled: row.enabled,
      issuer: row.issuer,
      clientId: row.client_id,
      hasClientSecret: true, // the column is NOT NULL; the value itself is never selected here
      allowedDomains: row.allowed_domains,
      jitEnabled: row.jit_enabled,
      acceptIdpMfa: row.accept_idp_mfa,
      enforceSso: row.enforce_sso,
      verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
      redirectUri: redirect,
      updatedAt: row.updated_at.toISOString(),
    };
  }
}
