import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { AiSettingsUpdateRequestSchema, STANDARD_TERMS_VERSION } from '@audit/shared';
import type {
  AiBudgetSettings,
  AiSettingsDto,
  AiSettingsUpdateRequest,
  AiSubProcessorDto,
  LlmPolicyTier,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { ByokSecretsService } from '../crypto-keys/byok-secrets.service';
import { DbService } from '../db/db.service';
import { AiDisabledException, LlmGatewayError } from './llm.errors';
import { LLM_CONFIG, isAiEnabled } from './llm.config';
import type { LlmConfig } from './llm.config';
import { LLM_SYSTEM_USER_ID } from './llm-metering.service';
import { providerSatisfiesTier, selectableTiers } from './tier-policy';
import type { OrgAiPolicyState } from './tier-policy';

/** Mirrors the column defaults in 0021_llm.sql (used when an org has no row yet). */
export const DEFAULT_BUDGETS: AiBudgetSettings = {
  perAuditTokens: 200_000,
  monthlyTokens: 5_000_000,
  perAuditCostMicros: 5_000_000,
  monthlyCostMicros: 100_000_000,
};

type SettingsRow = {
  ai_enabled: boolean;
  policy_tier: LlmPolicyTier;
  per_audit_tokens: string;
  monthly_tokens: string;
  per_audit_cost_micros: string;
  monthly_cost_micros: string;
  debug_retention_enabled: boolean;
  debug_retention_expires_at: Date | null;
  byok_key_ref: string | null;
};

type AcceptanceRow = { accepted_by: string; accepted_at: Date; terms_version: string };

/** Effective budgets: what is stored, capped by the operator ceiling. A stored value can never exceed the ceiling. */
export function effectiveBudgets(stored: AiBudgetSettings, config: LlmConfig): AiBudgetSettings {
  const c = config.budgetCeilings;
  return {
    perAuditTokens: Math.min(stored.perAuditTokens, c.perAuditTokens),
    monthlyTokens: Math.min(stored.monthlyTokens, c.monthlyTokens),
    perAuditCostMicros: Math.min(stored.perAuditCostMicros, c.perAuditCostMicros),
    monthlyCostMicros: Math.min(stored.monthlyCostMicros, c.monthlyCostMicros),
  };
}

export interface GatewayOrgState {
  policy: OrgAiPolicyState;
  budgets: AiBudgetSettings;
  debug: { enabled: boolean; expiresAt: Date | null };
}

const SELECT_SETTINGS = `SELECT ai_enabled, policy_tier, per_audit_tokens, monthly_tokens, per_audit_cost_micros, monthly_cost_micros,
       debug_retention_enabled, debug_retention_expires_at, byok_key_ref
  FROM org_ai_settings WHERE org_id = $1::uuid`;

const SELECT_LATEST_ACCEPTANCE = `SELECT accepted_by, accepted_at, terms_version
  FROM llm_policy_acceptances WHERE org_id = $1::uuid ORDER BY accepted_at DESC, id DESC LIMIT 1`;

function budgetsFromRow(r: SettingsRow): AiBudgetSettings {
  return {
    perAuditTokens: Number(r.per_audit_tokens),
    monthlyTokens: Number(r.monthly_tokens),
    perAuditCostMicros: Number(r.per_audit_cost_micros),
    monthlyCostMicros: Number(r.monthly_cost_micros),
  };
}

/**
 * Org AI settings (owner only) and the read path the gateway uses. Everything runs through DbService.withTenant with bound
 * parameters. Column names never come from a request: updates write a FIXED set of columns computed from a validated body.
 */
@Injectable()
export class AiSettingsService {
  constructor(
    private readonly db: DbService,
    @Inject(LLM_CONFIG) private readonly config: LlmConfig | null,
    // Phase 7b (global CryptoKeysModule). Optional so the module graph and the specs work without it; the BYOK resolver
    // fails closed in that case anyway.
    @Optional() private readonly byok?: ByokSecretsService,
  ) {}

  private requireConfig(): LlmConfig {
    if (!isAiEnabled() || !this.config) throw new AiDisabledException();
    return this.config;
  }

  /** Read path for the gateway. No row means the restrictive defaults: AI off for this org. */
  async loadGatewayState(orgId: string): Promise<GatewayOrgState> {
    const config = this.requireConfig();
    return this.db.withTenant({ orgId, userId: LLM_SYSTEM_USER_ID }, async (c) => {
      const s = (await c.query<SettingsRow>(SELECT_SETTINGS, [orgId])).rows[0];
      const acc = (await c.query<AcceptanceRow>(SELECT_LATEST_ACCEPTANCE, [orgId])).rows[0];
      // Legacy switch from 0007: llm_policy = 'disabled' still means "no AI". Missing row = not disabled.
      const legacy = (
        await c.query<{ llm_policy: string }>('SELECT llm_policy FROM org_policies WHERE org_id = $1::uuid', [orgId])
      ).rows[0];
      const stored = s ? budgetsFromRow(s) : DEFAULT_BUDGETS;
      return {
        policy: {
          orgId,
          aiEnabled: s?.ai_enabled ?? false,
          policyTier: s?.policy_tier ?? 'zdr_only',
          legacyDisabled: legacy?.llm_policy === 'disabled',
          byokKeyRef: s?.byok_key_ref ?? null,
          latestAcceptanceTermsVersion: acc?.terms_version ?? null,
        },
        budgets: effectiveBudgets(stored, config),
        debug: {
          // An expired window counts as off even if the flag was never cleared.
          enabled: !!s?.debug_retention_enabled && !!s.debug_retention_expires_at && s.debug_retention_expires_at.getTime() > Date.now(),
          expiresAt: s?.debug_retention_expires_at ?? null,
        },
      };
    });
  }

  async getSettings(user: AuthUser): Promise<AiSettingsDto> {
    const config = this.requireConfig();
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      // Orgs have no row until first use; the defaults are the restrictive ones (same pattern as org_policies).
      await c.query('INSERT INTO org_ai_settings (org_id) VALUES ($1::uuid) ON CONFLICT (org_id) DO NOTHING', [user.orgId]);
      const row = (await c.query<SettingsRow>(SELECT_SETTINGS, [user.orgId])).rows[0]!;
      const acc = (await c.query<AcceptanceRow>(SELECT_LATEST_ACCEPTANCE, [user.orgId])).rows[0];
      return this.toDto(row, acc, config, user.orgId);
    });
  }

  /** Owner-only (the controller enforces it with @Roles('owner')). Partial update; writes audit_log rows. */
  async updateSettings(user: AuthUser, rawBody: unknown): Promise<AiSettingsDto> {
    const config = this.requireConfig();
    const parsed = AiSettingsUpdateRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      // Paths and zod messages only, never submitted values (a mistaken body could contain a key).
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body: AiSettingsUpdateRequest = parsed.data;
    if (Object.keys(body).length === 0) throw new BadRequestException('Invalid request: no settings to update');

    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      await c.query('INSERT INTO org_ai_settings (org_id) VALUES ($1::uuid) ON CONFLICT (org_id) DO NOTHING', [user.orgId]);
      const before = (await c.query<SettingsRow>(`${SELECT_SETTINGS} FOR UPDATE`, [user.orgId])).rows[0]!;
      const acc = (await c.query<AcceptanceRow>(SELECT_LATEST_ACCEPTANCE, [user.orgId])).rows[0];

      const aiEnabled = body.aiEnabled ?? before.ai_enabled;
      const tier = body.policyTier ?? before.policy_tier;
      const byokRef = body.byokKeyRef === undefined ? before.byok_key_ref : body.byokKeyRef;

      // Tier must be one this org can actually use (operator allows it and a provider exists for it).
      if (body.policyTier !== undefined && !selectableTiers(config, user.orgId).includes(tier)) {
        throw new LlmGatewayError('policy_blocked');
      }
      if (tier === 'byok' && !byokRef) throw new BadRequestException('Invalid request: byokKeyRef: required for the byok tier');
      // A reference may only be saved if an ACTIVE key with that ref exists (7b). Never echoes the ref's content.
      if (byokRef && body.byokKeyRef !== undefined && this.byok && !(await this.byok.exists(user.orgId, byokRef))) {
        throw new BadRequestException('Invalid request: byokKeyRef: no active key with this reference');
      }

      // 'standard' needs a CURRENT acceptance. Accepting is a recorded, append-only act by this owner.
      let recordAcceptance = false;
      if (body.acceptStandardTerms !== undefined) {
        if (body.acceptStandardTerms.termsVersion !== STANDARD_TERMS_VERSION) {
          throw new BadRequestException('Invalid request: acceptStandardTerms.termsVersion: does not match the current terms');
        }
        recordAcceptance = tier === 'standard';
      }
      const accCurrent = acc?.terms_version === STANDARD_TERMS_VERSION;
      if (tier === 'standard' && !accCurrent && !recordAcceptance) throw new LlmGatewayError('standard_not_accepted');

      const prevBudgets = budgetsFromRow(before);
      const budgets: AiBudgetSettings = { ...prevBudgets, ...(body.budgets ?? {}) };
      const ceil = config.budgetCeilings;
      const over = (Object.keys(budgets) as (keyof AiBudgetSettings)[]).filter((k) => budgets[k] > ceil[k]);
      if (over.length > 0) {
        throw new BadRequestException(`Invalid request: budgets.${over.join(', budgets.')}: exceeds the allowed maximum`);
      }

      let debugEnabled = before.debug_retention_enabled;
      let debugExpires = before.debug_retention_expires_at;
      if (body.debugRetention) {
        debugEnabled = body.debugRetention.enabled;
        debugExpires = debugEnabled ? new Date(Date.now() + body.debugRetention.hours! * 3_600_000) : null;
      }

      if (recordAcceptance) {
        await c.query(
          `INSERT INTO llm_policy_acceptances (org_id, accepted_by, terms_version, vendors_snapshot)
           VALUES ($1::uuid, $2::uuid, $3, $4::jsonb)`,
          [user.orgId, user.userId, STANDARD_TERMS_VERSION, JSON.stringify(this.vendorSnapshot(config))],
        );
        await c.query(
          `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
           VALUES ($1::uuid, $2::uuid, 'ai_settings.standard_terms_accepted', 'org_ai_settings', $3::jsonb)`,
          [user.orgId, user.userId, JSON.stringify({ termsVersion: STANDARD_TERMS_VERSION })],
        );
      }

      const after = (
        await c.query<SettingsRow>(
          `UPDATE org_ai_settings
              SET ai_enabled = $2::boolean, policy_tier = $3, per_audit_tokens = $4::bigint, monthly_tokens = $5::bigint,
                  per_audit_cost_micros = $6::bigint, monthly_cost_micros = $7::bigint,
                  debug_retention_enabled = $8::boolean, debug_retention_expires_at = $9::timestamptz,
                  byok_key_ref = $10, updated_by = $11::uuid
            WHERE org_id = $1::uuid
        RETURNING ai_enabled, policy_tier, per_audit_tokens, monthly_tokens, per_audit_cost_micros, monthly_cost_micros,
                  debug_retention_enabled, debug_retention_expires_at, byok_key_ref`,
          [
            user.orgId,
            aiEnabled,
            tier,
            budgets.perAuditTokens,
            budgets.monthlyTokens,
            budgets.perAuditCostMicros,
            budgets.monthlyCostMicros,
            debugEnabled,
            debugExpires ? debugExpires.toISOString() : null,
            byokRef,
            user.userId,
          ],
        )
      ).rows[0]!;

      // Field names and the non-sensitive enum/boolean transitions only. The key reference value is not written.
      const changed = Object.keys(body).filter((k) => k !== 'acceptStandardTerms');
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'ai_settings.updated', 'org_ai_settings', $3::jsonb)`,
        [
          user.orgId,
          user.userId,
          JSON.stringify({
            changedFields: changed,
            aiEnabled: { from: before.ai_enabled, to: after.ai_enabled },
            policyTier: { from: before.policy_tier, to: after.policy_tier },
          }),
        ],
      );

      const accAfter = recordAcceptance
        ? ({ accepted_by: user.userId, accepted_at: new Date(), terms_version: STANDARD_TERMS_VERSION } as AcceptanceRow)
        : acc;
      return this.toDto(after, accAfter, config, user.orgId);
    });
  }

  /** Vendors and retention facts shown to the owner at acceptance time. Facts come from operator config, with their verification date. */
  private vendorSnapshot(config: LlmConfig): AiSubProcessorDto[] {
    return config.providers
      .filter((p) => p.models.some((m) => providerSatisfiesTier('standard', p, m.zdrEligible, '')))
      .map((p) => ({ providerId: p.id, kind: p.kind, zdrEligible: p.zdrEligible, termsVerifiedAt: p.termsVerifiedAt ?? null }));
  }

  private toDto(row: SettingsRow, acc: AcceptanceRow | undefined, config: LlmConfig, orgId: string): AiSettingsDto {
    const tiers = selectableTiers(config, orgId);
    const subProcessors: AiSubProcessorDto[] = config.providers
      .filter((p) => tiers.some((t) => p.models.some((m) => providerSatisfiesTier(t, p, m.zdrEligible, orgId))))
      .map((p) => ({ providerId: p.id, kind: p.kind, zdrEligible: p.zdrEligible, termsVerifiedAt: p.termsVerifiedAt ?? null }));
    return {
      featureEnabled: true, // this code only runs when FEATURE_AI_ENABLED is true
      aiEnabled: row.ai_enabled,
      policyTier: row.policy_tier,
      availableTiers: tiers,
      standardTermsVersion: STANDARD_TERMS_VERSION,
      standardAcceptance: acc
        ? {
            acceptedAt: acc.accepted_at.toISOString(),
            acceptedByUserId: acc.accepted_by,
            termsVersion: acc.terms_version,
            current: acc.terms_version === STANDARD_TERMS_VERSION,
          }
        : null,
      budgets: effectiveBudgets(budgetsFromRow(row), config),
      debugRetention: {
        enabled: row.debug_retention_enabled && !!row.debug_retention_expires_at && row.debug_retention_expires_at.getTime() > Date.now(),
        expiresAt: row.debug_retention_expires_at ? row.debug_retention_expires_at.toISOString() : null,
      },
      byokKeyRef: row.byok_key_ref,
      subProcessors,
    };
  }
}
