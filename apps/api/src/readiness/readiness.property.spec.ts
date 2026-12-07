// Property tests for the module 21 verdict. WRITTEN, NOT RUN (build-only phase).
// fast-check is not a dependency of this repo. These use plain vitest loops over a seeded PRNG so they are
// reproducible; if fast-check is later added (TODO(pin on first install): fast-check, dev dependency of apps/api),
// the generators below map 1:1 to fc.record/fc.constantFrom.
import {
  BUILTIN_POLICY,
  CHECK_OUTCOMES,
  evaluateReadiness,
  mergePolicies,
  weakeningRules,
  type CheckOutcome,
  type PolicyRule,
  type ReadinessCheckFact,
  type ReadinessPolicy,
} from '@audit/shared';

/** mulberry32: tiny deterministic PRNG. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MODULES = ['01', '05', '06', '09', '13', '14', '17', '18'];
const CHECKS = ['a', 'b', 'c', 'secrets_in_files', 'lockfiles', 'known_vulnerabilities', 'appsec_static_rules', 'backup_restore_test_evidence'];

function genFacts(r: () => number): ReadinessCheckFact[] {
  const n = Math.floor(r() * 14);
  return Array.from({ length: n }, () => ({
    moduleId: MODULES[Math.floor(r() * MODULES.length)] as string,
    checkId: CHECKS[Math.floor(r() * CHECKS.length)] as string,
    outcome: CHECK_OUTCOMES[Math.floor(r() * CHECK_OUTCOMES.length)] as CheckOutcome,
    mandatory: r() < 0.4,
    evidenceCount: r() < 0.5 ? 0 : Math.floor(r() * 3),
  }));
}

function genOrg(r: () => number): ReadinessPolicy | null {
  if (r() < 0.4) return null;
  const rules: PolicyRule[] = Array.from({ length: Math.floor(r() * 5) }, () => ({
    moduleId: MODULES[Math.floor(r() * MODULES.length)] as string,
    checkId: CHECKS[Math.floor(r() * CHECKS.length)] as string,
    tier: r() < 0.5 ? 'mandatory' : 'recommended',
  }));
  return { source: 'org', version: 1 + Math.floor(r() * 5), rules };
}

const RUNS = 3000;
const BAD = new Set<CheckOutcome>(['failed', 'error', 'not_assessed']);
const key = (m: string, c: string): string => `${m}/${c}`;

/** Independent oracle: which (module, check) pairs MUST block, computed without evaluateReadiness. */
function mustBlock(facts: ReadinessCheckFact[], org: ReadinessPolicy | null): string[] {
  const mandatory = new Set<string>();
  for (const rule of [...BUILTIN_POLICY.rules, ...(org?.rules ?? [])]) if (rule.tier === 'mandatory') mandatory.add(key(rule.moduleId, rule.checkId));
  for (const f of facts) if (f.mandatory) mandatory.add(key(f.moduleId, f.checkId));
  mandatory.delete(key('21', ''));
  const blocking: string[] = [];
  for (const k of mandatory) {
    const rows = facts.filter((f) => key(f.moduleId, f.checkId) === k);
    if (rows.length === 0) {
      blocking.push(k); // mandatory but no result row: counts as not assessed
      continue;
    }
    const effBad = rows.some((f) => {
      const advisoryNoEvidence = ['14', '17', '18'].includes(f.moduleId) && f.outcome === 'passed' && !((f.evidenceCount ?? 0) >= 1);
      return BAD.has(f.outcome) || advisoryNoEvidence;
    });
    if (effBad) blocking.push(k);
  }
  return blocking;
}

describe('evaluateReadiness properties', () => {
  it('I1: never "ready" while any mandatory check is failed, error, not assessed or missing', () => {
    const r = rng(1);
    for (let i = 0; i < RUNS; i++) {
      const facts = genFacts(r);
      const org = genOrg(r);
      const res = evaluateReadiness(BUILTIN_POLICY, org, facts);
      const blocking = mustBlock(facts, org);
      if (blocking.length > 0) {
        expect(res.verdict).toBe('not_ready');
        const reported = new Set(res.mandatoryBlockers.map((b) => key(b.moduleId, b.checkId)));
        for (const k of blocking) expect(reported.has(k)).toBe(true);
      }
    }
  });

  it('I2: "ready" implies at least one passed check, no blockers and no recommended gaps', () => {
    const r = rng(2);
    let sawReady = 0;
    for (let i = 0; i < RUNS * 3; i++) {
      // Bias towards good outcomes so "ready" actually occurs in the sample.
      // Every built-in rule gets a passed fact, otherwise "missing mandatory result" would always block.
      const base: ReadinessCheckFact[] = BUILTIN_POLICY.rules.map((x) => ({ moduleId: x.moduleId, checkId: x.checkId, outcome: 'passed', mandatory: false, evidenceCount: 2 }));
      const facts = [...base, ...genFacts(r)].map((f) => ({ ...f, outcome: r() < 0.85 ? ('passed' as const) : f.outcome, evidenceCount: 2 }));
      const res = evaluateReadiness(BUILTIN_POLICY, genOrg(r), facts);
      if (res.verdict === 'ready_based_on_assessed_scope') {
        sawReady++;
        expect(res.assessedCheckCount).toBeGreaterThanOrEqual(1);
        expect(res.mandatoryBlockers).toHaveLength(0);
        expect(res.recommendedGaps).toHaveLength(0);
      }
      if (res.assessedCheckCount === 0) expect(res.verdict).toBe('not_ready');
    }
    // Guard against a vacuous test: the generator must have produced some "ready" runs.
    expect(sawReady).toBeGreaterThan(0);
  });

  it('empty input is not_ready (a missing result is never a pass)', () => {
    const res = evaluateReadiness(BUILTIN_POLICY, null, []);
    expect(res.verdict).toBe('not_ready');
    expect(res.mandatoryBlockers.length).toBeGreaterThan(0);
    expect(res.mandatoryBlockers.every((b) => b.reasonCode === 'check_not_in_results' && b.outcome === 'not_assessed')).toBe(true);
  });

  it('I3: an advisory "passed" without evidence behaves as not assessed', () => {
    const only: ReadinessCheckFact = { moduleId: '17', checkId: 'backup_restore_test_evidence', outcome: 'passed', mandatory: true, evidenceCount: 0 };
    const res = evaluateReadiness({ source: 'builtin', version: 1, rules: [] }, null, [only]);
    expect(res.verdict).toBe('not_ready');
    expect(res.mandatoryBlockers[0]?.outcome).toBe('not_assessed');
    const withEvidence = evaluateReadiness({ source: 'builtin', version: 1, rules: [] }, null, [{ ...only, evidenceCount: 1 }]);
    expect(withEvidence.verdict).toBe('ready_based_on_assessed_scope');
  });

  it('I4: an org policy can only add; weakening rules are detected and merge never lowers a tier', () => {
    const r = rng(4);
    for (let i = 0; i < RUNS; i++) {
      const org = genOrg(r);
      const merged = mergePolicies(BUILTIN_POLICY, org).tiers;
      for (const rule of BUILTIN_POLICY.rules.filter((x) => x.tier === 'mandatory' && x.moduleId !== '21' /* module 21 rules are ignored by design (READINESS_MODULE_ID) */)) {
        expect(merged.get(`${rule.moduleId}\u0000${rule.checkId}`)).toBe('mandatory');
      }
      if (org) {
        const weak = weakeningRules(BUILTIN_POLICY, org.rules);
        for (const w of weak) expect(w.tier).toBe('recommended');
      }
    }
    expect(weakeningRules(BUILTIN_POLICY, [{ moduleId: '06', checkId: 'secrets_in_files', tier: 'recommended' }])).toHaveLength(1);
    expect(weakeningRules(BUILTIN_POLICY, [{ moduleId: '06', checkId: 'secrets_in_files', tier: 'mandatory' }])).toHaveLength(0);
  });

  it('I5: result does not depend on fact order or on duplicate rows hiding a failure', () => {
    const r = rng(5);
    for (let i = 0; i < RUNS; i++) {
      const facts = genFacts(r);
      const org = genOrg(r);
      const shuffled = [...facts].sort(() => r() - 0.5);
      const a = evaluateReadiness(BUILTIN_POLICY, org, facts);
      const b = evaluateReadiness(BUILTIN_POLICY, org, shuffled);
      expect(b).toEqual(a);
      // A duplicate "passed" row can never turn a blocked verdict into a better one.
      const dup = [...facts, ...facts.map((f) => ({ ...f, outcome: 'passed' as const, evidenceCount: 5 }))];
      const c = evaluateReadiness(BUILTIN_POLICY, org, dup);
      expect(c.verdict === 'ready_based_on_assessed_scope' && a.verdict === 'not_ready' && a.mandatoryBlockers.some((x) => x.outcome === 'failed')).toBe(false);
    }
  });

  it('module 21 facts are ignored and wording never says "production ready" or "secure"', () => {
    const r = rng(6);
    for (let i = 0; i < 500; i++) {
      const res = evaluateReadiness(BUILTIN_POLICY, genOrg(r), [...genFacts(r), { moduleId: '21', checkId: 'x', outcome: 'failed', mandatory: true }]);
      expect(res.mandatoryBlockers.some((b) => b.moduleId === '21')).toBe(false);
      const text = `${res.label} ${res.statement}`.toLowerCase();
      expect(text).not.toMatch(/production[- ]ready|\bsecure\b|compliant/);
    }
  });

  it('policy version string names exactly the versions used', () => {
    expect(evaluateReadiness(BUILTIN_POLICY, null, []).policyVersion).toBe('builtin-1');
    expect(evaluateReadiness(BUILTIN_POLICY, { source: 'org', version: 3, rules: [] }, []).policyVersion).toBe('builtin-1+org-3');
  });
});
