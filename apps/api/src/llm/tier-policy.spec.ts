import { STANDARD_TERMS_VERSION } from '@audit/shared';
import { providerSatisfiesTier, resolveCandidates, selectableTiers } from './tier-policy';
import type { OrgAiPolicyState } from './tier-policy';
import { ORG_A, ORG_B, testConfig } from './testing/fixtures';

const state = (over: Partial<OrgAiPolicyState> = {}): OrgAiPolicyState => ({
  orgId: ORG_A,
  aiEnabled: true,
  policyTier: 'zdr_only',
  legacyDisabled: false,
  byokKeyRef: null,
  latestAcceptanceTermsVersion: null,
  ...over,
});
const ids = (s: OrgAiPolicyState, cfg = testConfig()) => {
  const d = resolveCandidates(s, 'triage', cfg);
  return d.ok ? d.candidates.map((c) => c.providerId) : d.code;
};

describe('policy tier gate', () => {
  it('zdr_only reaches only the ZDR provider and never falls back to a weaker one', () => {
    expect(ids(state())).toEqual(['vendor-zdr']);
    // Remove the ZDR vendor from routing: blocked, NOT silently routed to vendor-std.
    const cfg = testConfig();
    cfg.routing.triage = (cfg.routing.triage ?? []).filter((r) => r.provider !== 'vendor-zdr');
    expect(ids(state(), cfg)).toBe('policy_blocked');
  });

  it('a vendor that trains on API data is never reachable by an operator-paid tier', () => {
    expect(ids(state({ policyTier: 'standard', latestAcceptanceTermsVersion: STANDARD_TERMS_VERSION }))).toEqual(['vendor-zdr', 'vendor-std']);
  });

  it('standard needs an acceptance for the CURRENT terms version', () => {
    expect(ids(state({ policyTier: 'standard' }))).toBe('standard_not_accepted');
    expect(ids(state({ policyTier: 'standard', latestAcceptanceTermsVersion: 'old-version' }))).toBe('standard_not_accepted');
  });

  it('byok needs a key reference and only reaches byok providers', () => {
    expect(ids(state({ policyTier: 'byok' }))).toBe('policy_blocked');
    expect(ids(state({ policyTier: 'byok', byokKeyRef: 'ref:acme/key' }))).toEqual(['vendor-byok']);
  });

  it('self_hosted only reaches an endpoint configured for this org', () => {
    expect(ids(state({ policyTier: 'self_hosted' }))).toEqual(['local-llm']);
    expect(ids(state({ policyTier: 'self_hosted', orgId: ORG_B }))).toBe('policy_blocked');
  });

  it('byok and self_hosted are blocked unless the operator allows the tier in config', () => {
    const cfg = testConfig({ allowedTiers: ['zdr_only', 'standard'] });
    expect(ids(state({ policyTier: 'byok', byokKeyRef: 'ref:acme/key' }), cfg)).toBe('policy_blocked');
    expect(ids(state({ policyTier: 'self_hosted' }), cfg)).toBe('policy_blocked');
  });

  it('org opt-in is required, and the legacy disabled switch also turns AI off', () => {
    expect(ids(state({ aiEnabled: false }))).toBe('ai_not_enabled_for_org');
    expect(ids(state({ legacyDisabled: true }))).toBe('ai_not_enabled_for_org');
  });

  it('a model without ZDR cover is excluded from zdr_only even on a ZDR provider', () => {
    const cfg = testConfig();
    cfg.providers.find((p) => p.id === 'vendor-zdr')!.models[0]!.zdrEligible = false;
    expect(ids(state(), cfg)).toBe('policy_blocked');
  });

  it('providerSatisfiesTier excludes self-hosted from zdr_only and standard', () => {
    const local = testConfig().providers.find((p) => p.id === 'local-llm')!;
    expect(providerSatisfiesTier('zdr_only', local, true, ORG_A)).toBe(false);
    expect(providerSatisfiesTier('standard', local, true, ORG_A)).toBe(false);
  });

  it('selectableTiers lists only tiers with a usable provider for the org', () => {
    expect(selectableTiers(testConfig(), ORG_A)).toEqual(['zdr_only', 'standard', 'byok', 'self_hosted']);
    expect(selectableTiers(testConfig(), ORG_B)).toEqual(['zdr_only', 'standard', 'byok']);
    expect(selectableTiers(testConfig({ allowedTiers: ['zdr_only'] }), ORG_A)).toEqual(['zdr_only']);
  });
});
