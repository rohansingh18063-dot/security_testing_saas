// Module 21: production-readiness policy engine. Phase 6, builder 6a.
//
// A declarative, versioned policy lists which checks are mandatory blockers and which are only recommended.
// evaluateReadiness() is a PURE function over check outcomes. Invariants (property-tested in
// apps/api/src/readiness/readiness.property.spec.ts):
//   I1  never 'ready_based_on_assessed_scope' while any mandatory check is failed, error or not assessed
//       (a mandatory check that has no result row at all counts as not assessed);
//   I2  never 'ready_based_on_assessed_scope' when nothing was actually assessed as passed;
//   I3  an advisory module (14/17/18) 'passed' without evidence is treated as not assessed (defence in depth);
//   I4  a policy can be made stricter by an org but never weaker than the built-in policy or the plan's own
//       mandatory flags;
//   I5  the result never depends on input order.
// The verdict wording never says "production ready", "secure" or "compliant".
import { z } from 'zod';
import { isAdvisoryModule } from './advisory.js';
import type { CheckOutcome } from './outcome.js';

export const READINESS_MODULE_ID = '21';

export const READINESS_VERDICTS = ['not_ready', 'conditionally_ready', 'ready_based_on_assessed_scope'] as const;
export type ReadinessVerdict = (typeof READINESS_VERDICTS)[number];

export type ReadinessTier = 'mandatory' | 'recommended';

export interface PolicyRule {
  moduleId: string;
  checkId: string;
  tier: ReadinessTier;
}

export interface ReadinessPolicy {
  /** 'builtin' or 'org'. */
  source: 'builtin' | 'org';
  version: number;
  rules: PolicyRule[];
}

/** One check outcome as read from check_results (+ advisory_check_results.evidence_count for 14/17/18). */
export interface ReadinessCheckFact {
  moduleId: string;
  checkId: string;
  name?: string;
  outcome: CheckOutcome;
  /** The plan's own flag from MODULE_CHECKS / check_results.mandatory. It is a floor the policy cannot lower. */
  mandatory: boolean;
  /** Required for advisory modules; ignored otherwise. */
  evidenceCount?: number;
  reasonCode?: string | null;
}

export interface ReadinessItem {
  moduleId: string;
  checkId: string;
  name: string;
  outcome: CheckOutcome;
  tier: ReadinessTier;
  reasonCode: string;
}

export interface ReadinessResult {
  verdict: ReadinessVerdict;
  /** Plain-language title. Never "production ready". */
  label: string;
  /** One honest sentence for the page. */
  statement: string;
  policyVersion: string;
  mandatoryBlockers: ReadinessItem[];
  recommendedGaps: ReadinessItem[];
  /** Every check that was not_assessed or errored, mandatory or not: the scope nobody looked at. */
  unassessedScope: ReadinessItem[];
  assessedCheckCount: number;
}

export const VERDICT_LABELS: Record<ReadinessVerdict, string> = {
  not_ready: 'Not ready',
  conditionally_ready: 'Conditionally ready',
  ready_based_on_assessed_scope: 'No blockers found in the assessed scope',
};

const CAVEAT = 'This is not a guarantee. Anything listed as not assessed was not looked at.';

export const VERDICT_STATEMENTS: Record<ReadinessVerdict, string> = {
  not_ready: `At least one required check failed, errored or was not assessed. ${CAVEAT}`,
  conditionally_ready: `No required check is failing, but some recommended checks are open. ${CAVEAT}`,
  ready_based_on_assessed_scope: `Every required check that applies passed, and no recommended check is open. This covers only what was assessed. ${CAVEAT}`,
};

// ----------------------------------------------------------------------------- built-in policy
/**
 * Built-in policy v1. Mandatory here only lists checks the product already treats as blocking; the plan's
 * own `mandatory` flags are added on top at evaluation time (floor), so checks other builders add to MODULE_CHECKS
 * with mandatory=true are covered without editing this list.
 * Backup restore-test and privacy evidence start as RECOMMENDED because most new projects have none.
 * TODO(owner decision, OWNER-DECISIONS): should "backups verified" be mandatory for paid plans?
 */
export const BUILTIN_POLICY: ReadinessPolicy = {
  source: 'builtin',
  version: 1,
  rules: [
    { moduleId: '06', checkId: 'secrets_in_files', tier: 'mandatory' },
    { moduleId: '05', checkId: 'lockfiles', tier: 'mandatory' },
    { moduleId: '05', checkId: 'known_vulnerabilities', tier: 'mandatory' },
    { moduleId: '01', checkId: 'appsec_static_rules', tier: 'mandatory' },
    { moduleId: '06', checkId: 'secrets_in_git_history', tier: 'recommended' },
    { moduleId: '05', checkId: 'licenses', tier: 'recommended' },
    { moduleId: '17', checkId: 'backup_config_evidence', tier: 'recommended' },
    { moduleId: '17', checkId: 'backup_restore_test_evidence', tier: 'recommended' },
    { moduleId: '17', checkId: 'backup_rto_rpo_documented', tier: 'recommended' },
    { moduleId: '18', checkId: 'privacy_data_flow_inventory', tier: 'recommended' },
    { moduleId: '18', checkId: 'privacy_user_attestations', tier: 'recommended' },
    { moduleId: '14', checkId: 'business_logic_hypotheses', tier: 'recommended' },
  ],
};

// --------------------------------------------------------------------------- policy handling
export const PolicyRuleSchema = z
  .object({
    moduleId: z.string().regex(/^[0-9]{2}$/),
    checkId: z.string().regex(/^[a-z0-9_]{1,64}$/),
    tier: z.enum(['mandatory', 'recommended']),
  })
  .strict();

/** POST /v1/readiness/policy: creates the next org policy version. Rules are ADDITIONS to the built-in policy. */
export const OrgPolicyCreateRequestSchema = z
  .object({
    rules: z.array(PolicyRuleSchema).max(200),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type OrgPolicyCreateRequest = z.infer<typeof OrgPolicyCreateRequestSchema>;

const key = (moduleId: string, checkId: string): string => `${moduleId}\u0000${checkId}`;

/** Returns the rules where an org policy tries to LOWER a built-in mandatory rule (rejected by the API). */
export function weakeningRules(builtin: ReadinessPolicy, orgRules: readonly PolicyRule[]): PolicyRule[] {
  const mandatory = new Set(builtin.rules.filter((r) => r.tier === 'mandatory').map((r) => key(r.moduleId, r.checkId)));
  return orgRules.filter((r) => r.tier !== 'mandatory' && mandatory.has(key(r.moduleId, r.checkId)));
}

/**
 * Effective tier per check: the strictest of built-in, org and (at evaluation) the plan's flag. Order-independent.
 * The module-21 id is dropped: the engine never evaluates itself.
 */
export function mergePolicies(builtin: ReadinessPolicy, org: ReadinessPolicy | null): { tiers: Map<string, ReadinessTier>; version: string } {
  const tiers = new Map<string, ReadinessTier>();
  const apply = (rules: readonly PolicyRule[]): void => {
    for (const r of rules) {
      if (r.moduleId === READINESS_MODULE_ID) continue;
      const k = key(r.moduleId, r.checkId);
      // Strictest wins, so neither list order nor an org rule can lower a mandatory tier.
      tiers.set(k, tiers.get(k) === 'mandatory' || r.tier === 'mandatory' ? 'mandatory' : 'recommended');
    }
  };
  apply(builtin.rules);
  if (org) apply(org.rules);
  const version = `builtin-${builtin.version}` + (org ? `+org-${org.version}` : '');
  return { tiers, version };
}

// ------------------------------------------------------------------------------- evaluation
const BAD: ReadonlySet<CheckOutcome> = new Set<CheckOutcome>(['failed', 'error', 'not_assessed']);
const RANK: Record<CheckOutcome, number> = { failed: 5, error: 4, not_assessed: 3, passed: 2, not_applicable: 1 };

/** Applies I3 and returns the outcome the engine will use. */
export function effectiveOutcome(f: ReadinessCheckFact): { outcome: CheckOutcome; reasonCode: string } {
  if (f.outcome === 'passed' && isAdvisoryModule(f.moduleId) && !(typeof f.evidenceCount === 'number' && f.evidenceCount >= 1)) {
    return { outcome: 'not_assessed', reasonCode: 'no_evidence_items' };
  }
  return { outcome: f.outcome, reasonCode: f.reasonCode ?? defaultReason(f.outcome) };
}

function defaultReason(o: CheckOutcome): string {
  switch (o) {
    case 'failed':
      return 'check_failed';
    case 'error':
      return 'check_error';
    case 'not_assessed':
      return 'not_assessed';
    default:
      return o;
  }
}

/**
 * Pure verdict. `facts` are the audit's check results (module 21 itself is ignored). A policy rule with no matching
 * fact is evaluated as not_assessed ('check_not_in_results'): a mandatory check nobody ran blocks readiness.
 */
export function evaluateReadiness(
  builtin: ReadinessPolicy,
  org: ReadinessPolicy | null,
  facts: readonly ReadinessCheckFact[],
): ReadinessResult {
  const { tiers, version } = mergePolicies(builtin, org);

  // Collapse duplicates to the worst outcome so a repeated row can never hide a failure.
  const byKey = new Map<string, ReadinessCheckFact & { eff: { outcome: CheckOutcome; reasonCode: string } }>();
  for (const f of facts) {
    if (f.moduleId === READINESS_MODULE_ID) continue;
    const eff = effectiveOutcome(f);
    const k = key(f.moduleId, f.checkId);
    const prev = byKey.get(k);
    // Equal rank: the smaller reasonCode wins, so the result never depends on fact order.
    const worse = !prev || RANK[eff.outcome] > RANK[prev.eff.outcome] || (RANK[eff.outcome] === RANK[prev.eff.outcome] && eff.reasonCode < prev.eff.reasonCode);
    if (worse) {
      byKey.set(k, { ...f, mandatory: f.mandatory || (prev?.mandatory ?? false), eff });
    } else if (f.mandatory && !prev.mandatory) {
      byKey.set(k, { ...prev, mandatory: true });
    }
  }
  // Rules with no fact become not_assessed facts.
  for (const k of tiers.keys()) {
    if (byKey.has(k)) continue;
    const [moduleId = '', checkId = ''] = k.split('\u0000');
    byKey.set(k, {
      moduleId,
      checkId,
      outcome: 'not_assessed',
      mandatory: false,
      eff: { outcome: 'not_assessed', reasonCode: 'check_not_in_results' },
    });
  }

  const blockers: ReadinessItem[] = [];
  const gaps: ReadinessItem[] = [];
  const unassessed: ReadinessItem[] = [];
  let assessed = 0;

  for (const [k, f] of byKey) {
    const tier: ReadinessTier = f.mandatory || tiers.get(k) === 'mandatory' ? 'mandatory' : tiers.get(k) ?? 'recommended';
    const listed = tiers.has(k) || f.mandatory;
    const item: ReadinessItem = {
      moduleId: f.moduleId,
      checkId: f.checkId,
      name: f.name ?? f.checkId,
      outcome: f.eff.outcome,
      tier,
      reasonCode: f.eff.reasonCode,
    };
    if (f.eff.outcome === 'passed') assessed++;
    if (f.eff.outcome === 'not_assessed' || f.eff.outcome === 'error') unassessed.push(item);
    if (!listed || !BAD.has(f.eff.outcome)) continue;
    (tier === 'mandatory' ? blockers : gaps).push(item);
  }

  const order = (a: ReadinessItem, b: ReadinessItem): number =>
    a.moduleId.localeCompare(b.moduleId) || a.checkId.localeCompare(b.checkId);
  blockers.sort(order);
  gaps.sort(order);
  unassessed.sort(order);

  let verdict: ReadinessVerdict;
  if (blockers.length > 0 || assessed === 0) verdict = 'not_ready';
  else if (gaps.length > 0) verdict = 'conditionally_ready';
  else verdict = 'ready_based_on_assessed_scope';

  return {
    verdict,
    label: VERDICT_LABELS[verdict],
    statement:
      verdict === 'not_ready' && blockers.length === 0
        ? `Nothing was assessed as passed, so no verdict beyond "not ready" is possible. ${CAVEAT}`
        : VERDICT_STATEMENTS[verdict],
    policyVersion: version,
    mandatoryBlockers: blockers,
    recommendedGaps: gaps,
    unassessedScope: unassessed,
    assessedCheckCount: assessed,
  };
}

// ----------------------------------------------------------------------------------- DTOs
export interface ReadinessDto {
  auditId: string;
  projectId: string;
  computedAt: string;
  result: ReadinessResult;
}

export interface ReadinessPolicyDto {
  builtin: ReadinessPolicy;
  org: (ReadinessPolicy & { createdAt: string; note: string | null }) | null;
  /** Effective version string used for the next audit. */
  effectiveVersion: string;
}
