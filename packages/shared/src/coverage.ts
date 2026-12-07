// Coverage maths (Doc 09 section 3). Pure functions, no I/O.
//   coverage = assessed_checks / planned_checks   (not_applicable excluded from both)
//   displayed score only if coverage >= 80%
//   a score of 100 is impossible unless coverage is 100% and every mandatory check was assessed

import { isAssessed, type CheckResult } from './outcome.js';

export const COVERAGE_DISPLAY_THRESHOLD = 0.8;

export interface Coverage {
  /** Checks that produced passed/failed. */
  assessed: number;
  /** Checks planned, excluding not_applicable. */
  planned: number;
  /** assessed / planned in [0,1]; 0 when nothing is planned (no evidence of coverage). */
  ratio: number;
  /** Planned mandatory checks that are not assessed (not_assessed or error). */
  mandatoryMissing: number;
  /** Count of planned checks per non-assessed outcome, for "Partial assessment" UI. */
  notAssessed: number;
  errored: number;
}

export function computeCoverage(checks: readonly CheckResult[]): Coverage {
  let assessed = 0;
  let planned = 0;
  let mandatoryMissing = 0;
  let notAssessed = 0;
  let errored = 0;

  for (const c of checks) {
    if (c.outcome === 'not_applicable') continue;
    planned += 1;
    if (isAssessed(c.outcome)) {
      assessed += 1;
      continue;
    }
    if (c.outcome === 'not_assessed') notAssessed += 1;
    if (c.outcome === 'error') errored += 1;
    if (c.mandatory) mandatoryMissing += 1;
  }

  return {
    assessed,
    planned,
    ratio: planned === 0 ? 0 : assessed / planned,
    mandatoryMissing,
    notAssessed,
    errored,
  };
}

/** True when a numeric score may be shown; otherwise UI shows "n/a - insufficient coverage". */
export function displayedScoreAllowed(coverage: Coverage): boolean {
  return coverage.planned > 0 && coverage.ratio >= COVERAGE_DISPLAY_THRESHOLD;
}

/** "Partial assessment" badge: any planned mandatory check not assessed. */
export function isPartialAssessment(coverage: Coverage): boolean {
  return coverage.mandatoryMissing > 0;
}

/**
 * Applies the "100 is impossible" constraint: a score is capped at 99 unless
 * coverage is 100% of planned checks and no mandatory check is missing.
 * Returns null when the score must not be displayed.
 */
export function applyScoreConstraints(rawScore: number, coverage: Coverage): number | null {
  if (!displayedScoreAllowed(coverage)) return null;
  const clamped = Math.min(100, Math.max(0, rawScore));
  const full = coverage.ratio === 1 && coverage.mandatoryMissing === 0;
  return full ? clamped : Math.min(clamped, 99);
}
