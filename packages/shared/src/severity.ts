// Severity engine (Doc 03 section 0.1). Pure, deterministic, offline. AI never sets severity.
//
// severity = f(base, exploit_context, reachability, confidence)
//   base            CVSS band when a CVSS score is known, else the scanner / module rubric severity.
//   exploit context CISA KEV listing or high EPSS raises severity ONE step (never two, even if both apply).
//   reachability    'unreachable' lowers severity ONE step. 'unknown' / missing: no change, flagged.
//   confidence      does NOT move severity here. It is applied by the score formula (CONFIDENCE_FACTORS),
//                   so a "potential" finding keeps an honest severity and a reduced weight.
// Signals we do not have offline (EPSS, KEV, CVSS, reachability) are listed in basis.unavailableSignals
// and cause no adjustment. Bump RUBRIC_VERSION whenever a threshold or rule changes.

import type { Confidence, Severity } from './finding.js';

export const RUBRIC_VERSION = '1.0.0';

/** Ascending order: index = rank. */
export const SEVERITY_ORDER: readonly Severity[] = ['info', 'low', 'medium', 'high', 'critical'];

/** EPSS probability (0..1) at or above which exploit context raises severity. Documented, tunable via version bump. */
export const EPSS_HIGH_THRESHOLD = 0.5;

export type Reachability = 'reachable' | 'unreachable' | 'unknown';

export interface SeverityInput {
  moduleId: string;
  scannerSeverity: Severity;
  confidence: Confidence;
  cvssScore?: number | null;
  epss?: number | null;
  kev?: boolean | null;
  reachability?: Reachability | null;
}

export interface SeverityAdjustment {
  rule: string;
  from: Severity;
  to: Severity;
  reason: string;
}

export interface SeverityBasis {
  rubricVersion: string;
  scannerSeverity: Severity;
  cvssScore: number | null;
  epss: number | null;
  kev: boolean | null;
  reachability: string | null;
  unavailableSignals: string[];
  adjustments: SeverityAdjustment[];
}

const rank = (s: Severity): number => SEVERITY_ORDER.indexOf(s);
const up = (s: Severity): Severity => SEVERITY_ORDER[Math.min(rank(s) + 1, SEVERITY_ORDER.length - 1)]!;
const down = (s: Severity): Severity => SEVERITY_ORDER[Math.max(rank(s) - 1, 0)]!;

/** CVSS qualitative bands (FIRST CVSS spec: 0.1-3.9 low, 4-6.9 medium, 7-8.9 high, 9-10 critical; 0 none -> info). */
export function severityFromCvss(score: number): Severity {
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  if (score > 0) return 'low';
  return 'info';
}

function validCvss(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10;
}
function validEpss(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

export function computeSeverity(input: SeverityInput): { severity: Severity; basis: SeverityBasis } {
  const cvss = validCvss(input.cvssScore) ? input.cvssScore : null;
  const epss = validEpss(input.epss) ? input.epss : null;
  const kev = typeof input.kev === 'boolean' ? input.kev : null;
  const reach = input.reachability ?? null;

  const unavailableSignals: string[] = [];
  const adjustments: SeverityAdjustment[] = [];

  // Only module 05 (dependencies) has CVE-style signals; other modules use the rubric directly,
  // so missing EPSS/KEV there is not "unavailable", it is simply not part of their rubric.
  const usesVulnSignals = input.moduleId === '05';
  if (usesVulnSignals) {
    if (cvss === null) unavailableSignals.push('cvss');
    if (epss === null) unavailableSignals.push('epss');
    if (kev === null) unavailableSignals.push('kev');
  }
  if (reach === null || reach === 'unknown') unavailableSignals.push('reachability');

  let current: Severity = input.scannerSeverity;

  // 1. Base: CVSS band wins over the scanner label when we have a score (Doc 03: base = CVSS).
  if (cvss !== null) {
    const base = severityFromCvss(cvss);
    if (base !== current) {
      adjustments.push({
        rule: 'cvss_base',
        from: current,
        to: base,
        reason: `Base severity taken from CVSS score ${cvss} instead of the scanner label.`,
      });
      current = base;
    }
  }

  // 2. Exploit context: at most one step up.
  const kevHit = kev === true;
  const epssHit = epss !== null && epss >= EPSS_HIGH_THRESHOLD;
  if ((kevHit || epssHit) && current !== 'critical') {
    const to = up(current);
    adjustments.push({
      rule: kevHit ? 'kev_listed' : 'epss_high',
      from: current,
      to,
      reason: kevHit
        ? 'Listed in the CISA Known Exploited Vulnerabilities catalog.'
        : `EPSS ${epss} is at or above ${EPSS_HIGH_THRESHOLD}.`,
    });
    current = to;
  }

  // 3. Reachability: only an explicit 'unreachable' lowers severity, one step.
  if (reach === 'unreachable' && current !== 'info') {
    const to = down(current);
    adjustments.push({
      rule: 'unreachable',
      from: current,
      to,
      reason: 'The vulnerable code path was determined to be unreachable.',
    });
    current = to;
  }

  return {
    severity: current,
    basis: {
      rubricVersion: RUBRIC_VERSION,
      scannerSeverity: input.scannerSeverity,
      cvssScore: cvss,
      epss,
      kev,
      reachability: reach,
      unavailableSignals,
      adjustments,
    },
  };
}
