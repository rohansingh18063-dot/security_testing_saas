import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { LlmEndpointNameRequestSchema, LlmEndpointSetRequestSchema } from '@audit/shared';
import type { LlmEndpointDto, LlmEndpointNetworkPolicy } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import type { DnsPort, ResolvedAddress } from '../live-targets/target-validator';
import { ByokSecretsService } from './byok-secrets.service';
import { ENDPOINT_DNS_PORT, ENDPOINT_POLICY, checkEndpointUrl } from './llm-endpoint.guard';
import type { EndpointPolicy } from './llm-endpoint.guard';
import { KEYS_SYSTEM_ACTOR_ID } from './key-store';

type Row = {
  name: string;
  base_url: string;
  model: string;
  api_key_ref: string | null;
  status: 'active' | 'disabled';
  network_policy: LlmEndpointNetworkPolicy;
  validated_at: Date;
};
const COLS = 'name, base_url, model, api_key_ref, status, network_policy, validated_at';

/** What the gateway/HTTP client needs for one call. Contains NO key: the key is resolved separately by ref. */
export interface ResolvedEndpoint {
  baseUrl: string;
  host: string;
  port: number;
  scheme: 'https' | 'http';
  /** Connect ONLY to these addresses (first one), with Host/SNI = host, no redirects. */
  pinnedAddresses: ResolvedAddress[];
  model: string;
  apiKeyRef: string | null;
}

/**
 * Self-hosted LLM endpoint configuration per org. Every save AND every use runs the SSRF guard (llm-endpoint.guard.ts).
 * Owner-only for writes (controller). Nothing here sends a request to the endpoint: saving only validates the address.
 */
@Injectable()
export class LlmEndpointService {
  constructor(
    private readonly db: DbService,
    private readonly byok: ByokSecretsService,
    @Inject(ENDPOINT_POLICY) private readonly policy: EndpointPolicy,
    @Inject(ENDPOINT_DNS_PORT) private readonly dns: DnsPort,
  ) {}

  async list(user: AuthUser): Promise<LlmEndpointDto[]> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<Row>(`SELECT ${COLS} FROM org_llm_endpoints WHERE org_id = $1::uuid ORDER BY name`, [user.orgId]);
      return r.rows.map(toDto);
    });
  }

  async set(user: AuthUser, rawBody: unknown): Promise<LlmEndpointDto> {
    const parsed = LlmEndpointSetRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new BadRequestException(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`);
    }
    const b = parsed.data;
    const check = await checkEndpointUrl(b.baseUrl, this.policy, this.dns);
    // Fixed reason code only; the URL is not echoed (it may be an internal address the user is probing for).
    if (!check.ok) throw new BadRequestException(`Endpoint address refused: ${check.reason}`);
    if (b.apiKeyRef && !(await this.byok.exists(user.orgId, b.apiKeyRef))) {
      throw new BadRequestException('apiKeyRef: no active stored key with that reference');
    }

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<Row>(
        `INSERT INTO org_llm_endpoints (org_id, name, base_url, model, api_key_ref, status, network_policy, validated_at, created_by)
         VALUES ($1::uuid, $2, $3, $4, $5, 'active', $6, now(), $7::uuid)
         ON CONFLICT (org_id, name) DO UPDATE
           SET base_url = EXCLUDED.base_url, model = EXCLUDED.model, api_key_ref = EXCLUDED.api_key_ref, status = 'active',
               network_policy = EXCLUDED.network_policy, validated_at = now(), updated_at = now()
         RETURNING ${COLS}`,
        [user.orgId, b.name, check.baseUrl, b.model, b.apiKeyRef ?? null, check.networkPolicy, user.userId],
      );
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'llm_endpoint.set', 'org_llm_endpoints', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ name: b.name, networkPolicy: check.networkPolicy })],
      );
      return toDto(r.rows[0]!);
    });
  }

  async disable(user: AuthUser, rawBody: unknown): Promise<LlmEndpointDto> {
    const parsed = LlmEndpointNameRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid request: name: invalid');
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      const r = await c.query<Row>(
        `UPDATE org_llm_endpoints SET status = 'disabled', updated_at = now()
          WHERE org_id = $1::uuid AND name = $2 RETURNING ${COLS}`,
        [user.orgId, parsed.data.name],
      );
      if (r.rows.length === 0) throw new NotFoundException('No endpoint with that name');
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'llm_endpoint.disabled', 'org_llm_endpoints', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ name: parsed.data.name })],
      );
      return toDto(r.rows[0]!);
    });
  }

  /**
   * For the gateway, right before a call. Re-validates (DNS may have changed since saving). Returns null when the endpoint
   * is missing or disabled; THROWS a plain Error('endpoint_refused:<reason>') when the address no longer passes,
   * so the caller fails closed instead of connecting somewhere new.
   */
  async resolveForUse(orgId: string, name: string): Promise<ResolvedEndpoint | null> {
    const row = await this.db.withTenant({ orgId, userId: KEYS_SYSTEM_ACTOR_ID }, async (c) => {
      const r = await c.query<Row>(`SELECT ${COLS} FROM org_llm_endpoints WHERE org_id = $1::uuid AND name = $2 AND status = 'active'`, [orgId, name]);
      return r.rows[0] ?? null;
    });
    if (!row) return null;
    const check = await checkEndpointUrl(row.base_url, this.policy, this.dns);
    if (!check.ok) throw new Error(`endpoint_refused:${check.reason}`);
    return {
      baseUrl: check.baseUrl,
      host: check.host,
      port: check.port,
      scheme: check.scheme,
      pinnedAddresses: check.addresses,
      model: row.model,
      apiKeyRef: row.api_key_ref,
    };
  }
}

const toDto = (r: Row): LlmEndpointDto => ({
  name: r.name,
  baseUrl: r.base_url,
  model: r.model,
  apiKeyRef: r.api_key_ref,
  status: r.status,
  networkPolicy: r.network_policy,
  validatedAt: r.validated_at.toISOString(),
});
