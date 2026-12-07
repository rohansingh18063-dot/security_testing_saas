import { STANDARD_TERMS_VERSION } from '@audit/shared';
import type { LlmPolicyTier, LlmPurpose } from '@audit/shared';
import type { LlmConfig, LlmProviderConfig } from './llm.config';
import type { Candidate } from './llm.types';

/** What the policy gate needs to know about an org. Loaded from org_ai_settings + the latest acceptance row. */
export interface OrgAiPolicyState {
  orgId: string;
  aiEnabled: boolean;
  policyTier: LlmPolicyTier;
  /** Legacy org_policies.llm_policy = 'disabled' also switches AI off. */
  legacyDisabled: boolean;
  byokKeyRef: string | null;
  latestAcceptanceTermsVersion: string | null;
}

export type TierDecision =
  | { ok: true; candidates: Candidate[] }
  | { ok: false; code: 'ai_not_enabled_for_org' | 'standard_not_accepted' | 'policy_blocked' };

/**
 * Does this provider/model satisfy the tier?
 * The rule is "never silently fall back to a weaker-policy provider" (docs/08 section 2.1.1): a candidate that does not
 * meet the tier is dropped, and if none are left the call is blocked.
 *   zdr_only   : operator ZDR agreement on the provider AND the model, vendor does not train on API data,
 *                not a byok-only provider, not a self-hosted endpoint.
 *   standard   : vendor does not train on API data, not byok-only, not self-hosted. Needs the acceptance record.
 *   byok       : only providers flagged byok, with the org's own key reference (the key is resolved later).
 *   self_hosted: only a self_hosted provider whose allowedOrgIds contains this org.
 * The 'trains on API data' flag blocks every operator-paid tier; a vendor that trains can only be reached through byok,
 * where the customer chose it with their own key and contract.
 */
export function providerSatisfiesTier(
  tier: LlmPolicyTier,
  p: LlmProviderConfig,
  modelZdrEligible: boolean,
  orgId: string,
): boolean {
  switch (tier) {
    case 'zdr_only':
      return p.zdrEligible && modelZdrEligible && !p.trainsOnApiData && !p.byok && p.kind !== 'self_hosted';
    case 'standard':
      return !p.trainsOnApiData && !p.byok && p.kind !== 'self_hosted';
    case 'byok':
      return p.byok && p.kind !== 'self_hosted';
    case 'self_hosted':
      return p.kind === 'self_hosted' && (p.allowedOrgIds ?? []).includes(orgId);
  }
}

/** Tier gate + routing in one pure function (unit-tested without Nest or a database). */
export function resolveCandidates(state: OrgAiPolicyState, purpose: LlmPurpose, config: LlmConfig): TierDecision {
  if (!state.aiEnabled || state.legacyDisabled) return { ok: false, code: 'ai_not_enabled_for_org' };

  const tier = state.policyTier;
  // zdr_only is always permitted; the other tiers only when the operator allows them in config.
  if (tier !== 'zdr_only' && !config.allowedTiers.includes(tier)) return { ok: false, code: 'policy_blocked' };

  if (tier === 'standard' && state.latestAcceptanceTermsVersion !== STANDARD_TERMS_VERSION) {
    return { ok: false, code: 'standard_not_accepted' };
  }
  if (tier === 'byok' && !state.byokKeyRef) return { ok: false, code: 'policy_blocked' };

  const providers = new Map(config.providers.map((p) => [p.id, p]));
  const out: Candidate[] = [];
  for (const route of config.routing[purpose] ?? []) {
    const p = providers.get(route.provider);
    const m = p?.models.find((x) => x.name === route.model);
    if (!p || !m) continue;
    if (!providerSatisfiesTier(tier, p, m.zdrEligible, state.orgId)) continue;
    out.push({
      providerId: p.id,
      model: m.name,
      maxContextTokens: m.maxContextTokens,
      inputPriceMicrosPerMTok: m.inputPriceMicrosPerMTok,
      outputPriceMicrosPerMTok: m.outputPriceMicrosPerMTok,
    });
  }
  // The routing table is per purpose, so a byok / self_hosted org needs those providers listed in routing too.
  if (out.length === 0) return { ok: false, code: 'policy_blocked' };
  return { ok: true, candidates: out };
}

/** Tiers an owner may pick: the operator's allowed list, plus zdr_only, filtered to those that have at least one usable route. */
export function selectableTiers(config: LlmConfig, orgId: string): LlmPolicyTier[] {
  const tiers: LlmPolicyTier[] = ['zdr_only', 'standard', 'byok', 'self_hosted'];
  return tiers.filter((t) => {
    if (t !== 'zdr_only' && !config.allowedTiers.includes(t)) return false;
    return config.providers.some((p) =>
      p.models.some((m) => providerSatisfiesTier(t, p, m.zdrEligible, orgId)),
    );
  });
}
