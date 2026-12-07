import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ByokKeyRevokeRequestSchema, ByokKeySetRequestSchema } from '@audit/shared';
import type { ByokKeyDto, ByokProvider } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { CryptoKeysError } from './crypto-keys.errors';
import { KEYS_SYSTEM_ACTOR_ID } from './key-store';
import { TenantKeyService } from './tenant-key.service';

type ListRow = { ref: string; provider: ByokProvider; status: 'active' | 'revoked'; created_at: Date; rotated_at: Date | null };

/** Same shape as 3a's ApiKeyResolver.byokKey; structural typing lets the integrator pass this class as the key resolver. */
export interface ByokKeyLookup {
  byokKey(orgId: string, ref: string): Promise<string | null>;
}

/**
 * Customer-supplied LLM provider keys (BYOK), stored as per-tenant envelopes in tenant_secrets (0032).
 *  - The key is accepted once (set/replace), encrypted at once, and never returned, logged, cached in plaintext or put in an
 *    error message. List/get return metadata only: not even a prefix or last-4.
 *  - The only plaintext path out is `byokKey()`, called by the LLM gateway right before the provider call.
 *  - org id for every operation comes from the session (set/revoke/list) or the gateway's trusted request (byokKey).
 */
@Injectable()
export class ByokSecretsService implements ByokKeyLookup {
  private readonly logger = new Logger(ByokSecretsService.name);

  constructor(
    private readonly db: DbService,
    private readonly keys: TenantKeyService,
  ) {}

  /** Owner-only (controller). Creates or replaces. Replacing is how a customer rotates its own key. */
  async setKey(user: AuthUser, rawBody: unknown): Promise<ByokKeyDto> {
    const parsed = ByokKeySetRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      // Paths and our own messages only. NEVER parsed.error.input or issue values: the body may contain the key.
      throw new BadRequestException(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`);
    }
    const { ref, provider, secret } = parsed.data;
    // A fresh row id every time: it is bound into the AAD, and the upsert below replaces the id together with the envelope.
    const id = randomUUID();
    const envelope = await this.encryptOrMap(user.orgId, secret, id);
    const dekVersion = Number(envelope.split('.')[1]);

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<ListRow>(
        `INSERT INTO tenant_secrets (id, org_id, ref, purpose, provider, status, envelope, dek_version, created_by)
         VALUES ($1::uuid, $2::uuid, $3, 'byok_llm_key', $4, 'active', $5, $6, $7::uuid)
         ON CONFLICT (org_id, ref) DO UPDATE
           SET id = EXCLUDED.id, provider = EXCLUDED.provider, status = 'active', envelope = EXCLUDED.envelope,
               dek_version = EXCLUDED.dek_version, rotated_at = now(), revoked_at = NULL
         RETURNING ref, provider, status, created_at, rotated_at`,
        [id, user.orgId, ref, provider, envelope, dekVersion, user.userId],
      );
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'byok_key.set', 'tenant_secrets', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ ref, provider })], // no secret, no fingerprint
      );
      return toDto(r.rows[0]!);
    });
  }

  async revokeKey(user: AuthUser, rawBody: unknown): Promise<ByokKeyDto> {
    const parsed = ByokKeyRevokeRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid request: ref: must look like ref:<name>');
    const { ref } = parsed.data;
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<ListRow>(
        `UPDATE tenant_secrets
            SET status = 'revoked', envelope = NULL, dek_version = NULL, revoked_at = now()
          WHERE org_id = $1::uuid AND ref = $2 AND status = 'active'
        RETURNING ref, provider, status, created_at, rotated_at`,
        [user.orgId, ref],
      );
      if (r.rows.length === 0) throw new NotFoundException('No active key with that reference');
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'byok_key.revoked', 'tenant_secrets', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ ref })],
      );
      return toDto(r.rows[0]!);
    });
  }

  /** Metadata only: the SELECT list never names envelope. */
  async listKeys(user: AuthUser): Promise<ByokKeyDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<ListRow>(
        `SELECT ref, provider, status, created_at, rotated_at
           FROM tenant_secrets WHERE org_id = $1::uuid AND purpose = 'byok_llm_key' ORDER BY ref`,
        [user.orgId],
      );
      return r.rows.map(toDto);
    });
  }

  /** For 3a's AI settings service: a byokKeyRef may only be saved if an ACTIVE key with that ref exists. */
  async exists(orgId: string, ref: string): Promise<boolean> {
    return this.db.withTenant({ orgId, userId: KEYS_SYSTEM_ACTOR_ID }, async (c) => {
      const r = await c.query(`SELECT 1 FROM tenant_secrets WHERE org_id = $1::uuid AND ref = $2 AND status = 'active'`, [orgId, ref]);
      return r.rows.length > 0;
    });
  }

  /**
   * Plaintext key for the gateway. Returns null (the gateway then fails closed: byok_unavailable) when the ref is missing,
   * revoked, the tenant is shredded, or the envelope fails authentication. The reason is logged as a CODE only.
   */
  async byokKey(orgId: string, ref: string): Promise<string | null> {
    const row = await this.db.withTenant({ orgId, userId: KEYS_SYSTEM_ACTOR_ID }, async (c) => {
      const r = await c.query<{ id: string; envelope: string }>(
        `SELECT id, envelope FROM tenant_secrets
          WHERE org_id = $1::uuid AND ref = $2 AND status = 'active' AND purpose = 'byok_llm_key'`,
        [orgId, ref],
      );
      return r.rows[0] ?? null;
    });
    if (!row) return null;
    try {
      return await this.keys.decrypt(orgId, 'byok_llm_key', row.envelope, row.id);
    } catch (e) {
      this.logger.warn(`byok key unavailable org=${orgId} code=${e instanceof CryptoKeysError ? e.code : 'error'}`);
      return null;
    }
  }

  private async encryptOrMap(orgId: string, secret: string, recordId: string): Promise<string> {
    try {
      return await this.keys.encrypt(orgId, 'byok_llm_key', secret, recordId);
    } catch (e) {
      if (e instanceof CryptoKeysError && e.code === 'tenant_shredded') throw new ConflictException('This organisation\'s encryption keys were destroyed');
      throw e;
    }
  }
}

const toDto = (r: ListRow): ByokKeyDto => ({
  ref: r.ref,
  provider: r.provider,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  rotatedAt: r.rotated_at ? r.rotated_at.toISOString() : null,
});
