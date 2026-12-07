import type { GroundTruth, MatchResult } from './match.js';

export interface FixtureResult {
  groundTruth: GroundTruth;
  match: MatchResult;
}

export interface ModuleMetrics {
  moduleId: string;
  /** Findings matched to confirmed issues. */
  truePositives: number;
  /** Findings matching no issue (includes look-alike hits and duplicates). */
  falsePositives: number;
  /** Subset of falsePositives that hit a look-alike (reported separately). */
  lookAlikeHits: number;
  /** Confirmed issues not found. */
  falseNegatives: number;
  /** Unconfirmed issues: reported separately, excluded from recall. */
  unconfirmedMatched: number;
  unconfirmedMissed: number;
  /** tp / (tp + fp); null when nothing was reported. */
  precision: number | null;
  /** tp / (tp + fn); null when no confirmed issues exist. */
  recall: number | null;
}

export interface SafeFixtureMetrics {
  fixtures: number;
  findings: number;
  /** Findings per safe fixture (the harness's safe-fixture false-positive rate). */
  findingsPerFixture: number | null;
}

export interface Metrics {
  perModule: ModuleMetrics[]; // sorted by moduleId
  safe: SafeFixtureMetrics;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

function empty(moduleId: string): ModuleMetrics {
  return {
    moduleId,
    truePositives: 0,
    falsePositives: 0,
    lookAlikeHits: 0,
    falseNegatives: 0,
    unconfirmedMatched: 0,
    unconfirmedMissed: 0,
    precision: null,
    recall: null,
  };
}

function finish(m: ModuleMetrics): ModuleMetrics {
  m.precision = ratio(m.truePositives, m.truePositives + m.falsePositives);
  m.recall = ratio(m.truePositives, m.truePositives + m.falseNegatives);
  return m;
}

export function computeMetrics(results: FixtureResult[]): Metrics {
  const byModule = new Map<string, ModuleMetrics>();
  const get = (id: string): ModuleMetrics => {
    let m = byModule.get(id);
    if (!m) {
      m = empty(id);
      byModule.set(id, m);
    }
    return m;
  };

  let safeFixtures = 0;
  let safeFindings = 0;

  for (const { groundTruth, match } of results) {
    for (const { issue } of match.matched) {
      if (issue.confirmed) get(issue.moduleId).truePositives++;
      else get(issue.moduleId).unconfirmedMatched++;
    }
    for (const issue of match.missedConfirmed) get(issue.moduleId).falseNegatives++;
    for (const issue of match.missedUnconfirmed) get(issue.moduleId).unconfirmedMissed++;
    for (const f of match.unmatchedFindings) get(f.moduleId).falsePositives++;
    for (const hit of match.lookAlikeHits) get(hit.finding.moduleId).lookAlikeHits++;

    if (groundTruth.kind === 'safe') {
      safeFixtures++;
      safeFindings += match.unmatchedFindings.length;
    }
  }

  const perModule = [...byModule.values()]
    .sort((a, b) => a.moduleId.localeCompare(b.moduleId))
    .map(finish);

  return {
    perModule,
    safe: {
      fixtures: safeFixtures,
      findings: safeFindings,
      findingsPerFixture: ratio(safeFindings, safeFixtures),
    },
  };
}
