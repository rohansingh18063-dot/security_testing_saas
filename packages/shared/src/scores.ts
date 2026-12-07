// Score model (Doc 09 section 3). Pure functions, no I/O. Versioned: SCORE_FORMULA_VERSION is stored with every
// score summary so old reports stay reproducible.
//
//   module_score = 100 - sum(severity_weight x confidence_factor x count_capped)
//   coverage     = assessed / planned (not_applicable excluded)         -> reuses computeCoverage
//   displayed    = module_score only if coverage >= 0.8
//   overall_cap  = min(overall, 100 x coverage weighted by module criticality)
//   100 is impossible unless coverage is 100% and every mandatory check was assessed.
//
// Choices the spec leaves open (documented, versioned with the formula):
//  - count_capped: per severity, the confidence-weighted finding count is capped at COUNT_CAP so one noisy rule
//    cannot push the penalty beyond a bounded value.
//  - overall raw score = criticality-weighted mean of the DISPLAYED module scores (modules with insufficient
//    coverage are left out of the mean; the coverage cap keeps the overall honest about them).
//  - modules with zero planned checks (everything not_applicable, or nothing planned) are left out of the
//    overall coverage and score.

import { computeCoverage, applyScoreConstraints } from './coverage.js';
import type { CheckOutcome } from './outcome.js';
import type { Confidence, Severity } from './finding.js';

export const SCORE_FORMULA_VERSION = '1.0.0';

export const SEVERITY_WEIGHTS: Record<Severity, number> = {
  critical: 25,
  high: 10,
  medium: 3,
  low: 1,
  info: 0,
};

export const CONFIDENCE_FACTORS: Record<Confidence, number> = {
  confirmed: 1.0,
  likely: 0.7,
  potential: 0.3,
  fp_candidate: 0,
};

/** Cap on the confidence-weighted finding count per severity (see header). */
export const COUNT_CAP = 10;

/** Relative importance of a module when weighting overall coverage and score. Initial values, versioned. */
export const MODULE_CRITICALITY: Record<string, number> = {
  '06': 1.0, // secrets
  '01': 1.0, // application security
  '05': 0.8, // dependencies
  '13': 0.7, // infrastructure
};
export const DEFAULT_MODULE_CRITICALITY = 0.5;

export function criticalityOf(moduleId: string): number {
  return MODULE_CRITICALITY[moduleId] ?? DEFAULT_MODULE_CRITICALITY;
}

export interface ScoreInputModule {
  moduleId: string;
  checks: { checkId: string; outcome: CheckOutcome; mandatory: boolean }[];
  findings: { severity: Severity; confidence: Confidence }[];
}

export interface ScoreInput {
  modules: ScoreInputModule[];
}

export interface ModuleScore {
  moduleId: string;
  score: number | null;
  coverage: number;
  displayed: 'score' | 'insufficient_coverage';
  partial: boolean;
}

export type Readiness = 'not_ready' | 'conditionally_ready' | 'ready_assessed_scope';

export interface ScoreSummary {
  formulaVersion: string;
  modules: ModuleScore[];
  overall: { score: number | null; cap: number; coverage: number; partial: boolean };
  readiness: Readiness;
}

function penaltyOf(findings: ScoreInputModule['findings']): number {
  const weighted: Record<string, number> = {};
  for (const f of findings) {
    weighted[f.severity] = (weighted[f.severity] ?? 0) + (CONFIDENCE_FACTORS[f.confidence] ?? 0);
  }
  let penalty = 0;
  for (const [sev, w] of Object.entries(weighted)) {
    penalty += (SEVERITY_WEIGHTS[sev as Severity] ?? 0) * Math.min(w, COUNT_CAP);
  }
  return penalty;
}

export function computeScores(input: ScoreInput): ScoreSummary {
  const modules: ModuleScore[] = [];
  let totalWeight = 0;
  let coverageWeighted = 0;
  let scoreWeight = 0;
  let scoreWeighted = 0;
  let anyPartial = false;
  let anyMandatoryFailed = false;
  let blockingFinding = false; // critical, confirmed or likely
  let warningFinding = false; // high, confirmed or likely

  for (const m of input.modules) {
    const cov = computeCoverage(m.checks.map((k) => ({ moduleId: m.moduleId, ...k })));
    const raw = Math.round(100 - penaltyOf(m.findings));
    let score = applyScoreConstraints(raw, cov);
    // docs/10 section 5.5: never 100 if any mandatory check is anything but passed / not_applicable
    // (a FAILED mandatory check counts as assessed in coverage, so it needs its own cap).
    const mandatoryFailedHere = m.checks.some((k) => k.mandatory && k.outcome === 'failed');
    if (score !== null && mandatoryFailedHere) score = Math.min(score, 99);
    const partial = cov.mandatoryMissing > 0;
    modules.push({
      moduleId: m.moduleId,
      score,
      coverage: cov.ratio,
      displayed: score === null ? 'insufficient_coverage' : 'score',
      partial,
    });
    if (partial) anyPartial = true;
    if (m.checks.some((k) => k.mandatory && k.outcome === 'failed')) anyMandatoryFailed = true;
    for (const f of m.findings) {
      const strong = f.confidence === 'confirmed' || f.confidence === 'likely';
      if (strong && f.severity === 'critical') blockingFinding = true;
      if (strong && f.severity === 'high') warningFinding = true;
    }
    if (cov.planned > 0) {
      const w = criticalityOf(m.moduleId);
      totalWeight += w;
      coverageWeighted += w * cov.ratio;
      if (score !== null) {
        scoreWeight += w;
        scoreWeighted += w * score;
      }
    }
  }

  const overallCoverage = totalWeight === 0 ? 0 : coverageWeighted / totalWeight;
  // Epsilon guards float noise; a cap of 100 is only reached at exactly full coverage.
  const cap = overallCoverage >= 1 ? 100 : Math.floor(overallCoverage * 100 + 1e-9);

  let overallScore: number | null = null;
  if (scoreWeight > 0) {
    const mean = Math.round(scoreWeighted / scoreWeight);
    let s = Math.min(mean, cap);
    // 100 only with full weighted coverage and no missing mandatory check.
    if (!(overallCoverage >= 1 && !anyPartial) || anyMandatoryFailed) s = Math.min(s, 99);
    overallScore = Math.max(0, s);
  }

  let readiness: Readiness;
  if (overallScore === null || anyMandatoryFailed || blockingFinding) {
    readiness = 'not_ready';
  } else if (anyPartial || overallCoverage < 1 || warningFinding || overallScore < 80) {
    readiness = 'conditionally_ready';
  } else {
    readiness = 'ready_assessed_scope';
  }

  return {
    formulaVersion: SCORE_FORMULA_VERSION,
    modules,
    overall: { score: overallScore, cap, coverage: overallCoverage, partial: anyPartial },
    readiness,
  };
}
