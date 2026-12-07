import type { GateResult, Thresholds } from './gates.js';
import type { FixtureResult, Metrics } from './metrics.js';
import { isTotal, type Row } from './rows.js';
import type { Interval } from './wilson.js';

export interface ReportMeta {
  /** ISO date or timestamp, supplied by the caller so rendering stays pure. */
  generatedAt: string;
  findingsFile?: string;
  scannerVersions?: string[];
}

export const fmtInterval = (iv: Interval | null): string =>
  iv === null ? 'not measured' : `${iv.value.toFixed(2)} [${iv.lo.toFixed(2)}, ${iv.hi.toFixed(2)}] N=${iv.n}`;

/**
 * One table, one row per module x language x split, then per-split and total rows per module.
 * Precision and recall each carry their own N and a 95% Wilson interval. No cross-module row.
 */
export function renderRowsTable(rows: Row[]): string[] {
  const out = [
    '| Module | Language | Split | TP | FP | FN | Precision [95% Wilson CI] N | Recall [95% Wilson CI] N |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const lang = r.language === 'all' ? '**all**' : r.language;
    const split = (r.split as string) === 'all' ? '**all**' : r.splitDefaulted ? `${r.split} (default)` : r.split;
    const mod = isTotal(r) ? `**${r.moduleId}**` : r.moduleId;
    out.push(`| ${mod} | ${lang} | ${split} | ${r.tp} | ${r.fp} | ${r.fn} | ${fmtInterval(r.precision)} | ${fmtInterval(r.recall)} |`);
  }
  return out;
}

export interface ReportInput {
  results: FixtureResult[];
  metrics: Metrics;
  gates: GateResult;
  thresholds: Thresholds;
  meta: ReportMeta;
  /** Rows from buildRows(countRows(...)). */
  rows: Row[];
}

const pct = (n: number | null): string => (n === null ? 'n/a' : n.toFixed(2));
const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function renderReport(input: ReportInput): string {
  const { results, metrics, gates, thresholds, meta, rows } = input;
  const out: string[] = [];

  out.push('# Accuracy baseline report', '');
  out.push(`- Generated: ${meta.generatedAt}`);
  out.push(`- Fixtures: ${results.map((r) => `${r.groundTruth.fixture} (${r.groundTruth.kind})`).join(', ') || 'none'}`);
  if (meta.findingsFile) out.push(`- Findings file: ${meta.findingsFile}`);
  if (meta.scannerVersions?.length) out.push(`- Scanners: ${meta.scannerVersions.join(', ')}`);
  out.push('');

  out.push('## Thresholds', '');
  out.push(
    `From docs/10-testing-and-qa-plan.md section 3: precision >= ${thresholds.minPrecision} per module; ` +
      `safe-fixture false-positive rate <= ${thresholds.maxSafeFpRate * 100}%. ` +
      'That section gives no recall threshold, so recall is reported but not gated. ' +
      'The false-positive rate is measured as findings per safe fixture.',
    '',
  );

  out.push(`## Gate result: ${gates.passed ? 'PASS' : 'FAIL'}`, '');
  if (gates.checks.length === 0) out.push('No gate could be evaluated (no findings and no safe fixtures).');
  for (const c of gates.checks) {
    out.push(`- ${c.passed ? 'PASS' : 'FAIL'}: ${c.name} = ${pct(c.actual)} (expected ${c.expected})`);
  }
  out.push('');

  out.push('## Per-module metrics', '');
  out.push(...renderRowsTable(rows));
  out.push('');
  out.push(
    'Unconfirmed issues (matched / missed): ' +
      (metrics.perModule.map((m) => `module ${m.moduleId} ${m.unconfirmedMatched} / ${m.unconfirmedMissed}`).join('; ') || 'none') +
      '. There is deliberately no cross-module "overall" row. Split "default" means the ground truth had no split field, so dev was assumed.',
    '',
  );
  out.push(
    'FP includes lookalike hits and duplicate findings for an already-matched issue. ' +
      'Unconfirmed issues are excluded from recall. ' +
      'Module 05: further advisories for a package that already matched are the same issue and are not counted as FP ' +
      `(${results.reduce((n, r) => n + r.match.extraAdvisories.length, 0)} extra advisories in this report).`,
    '',
  );

  out.push('## Safe fixtures', '');
  out.push(
    `${metrics.safe.fixtures} safe fixture(s), ${metrics.safe.findings} finding(s), ` +
      `${pct(metrics.safe.findingsPerFixture)} findings per safe fixture.`,
    '',
  );

  out.push('## Missed issues (false negatives)', '');
  const missed = results.flatMap((r) => r.match.missedConfirmed.map((i) => ({ fx: r.groundTruth.fixture, i })));
  if (missed.length === 0) out.push('None.');
  for (const { fx, i } of missed) {
    out.push(`- ${fx} ${i.id}: module ${i.moduleId}, ${i.category}, ${i.file}${i.line ? `:${i.line}` : ''}${i.package ? ` (${i.package})` : ''}`);
  }
  out.push('');

  out.push('## Unconfirmed issues (not in recall)', '');
  const unconf = results.flatMap((r) => [
    ...r.match.missedUnconfirmed.map((i) => ({ fx: r.groundTruth.fixture, i, found: false })),
    ...r.match.matched.filter((p) => !p.issue.confirmed).map((p) => ({ fx: r.groundTruth.fixture, i: p.issue, found: true })),
  ]);
  if (unconf.length === 0) out.push('None.');
  for (const { fx, i, found } of unconf) {
    out.push(`- ${fx} ${i.id}: module ${i.moduleId}, ${i.file}${i.line ? `:${i.line}` : ''}${i.package ? ` (${i.package})` : ''} - ${found ? 'found by scanner, can be marked confirmed' : 'not found'}`);
  }
  out.push('');

  out.push('## False positives', '');
  const fps = results.flatMap((r) => r.match.unmatchedFindings.map((f) => ({ fx: r.groundTruth.fixture, f, r })));
  if (fps.length === 0) out.push('None.');
  for (const { fx, f, r } of fps) {
    const hit = r.match.lookAlikeHits.find((h) => h.finding === f);
    out.push(
      `- ${fx}: module ${f.moduleId}, ${f.scanner} ${f.ruleId}, ${f.file ?? '(no file)'}${f.line ? `:${f.line}` : ''} - ${cell(f.title)}${hit ? ` [LOOKALIKE ${hit.lookAlike.id}: ${cell(hit.lookAlike.why)}]` : ''}`,
    );
  }
  out.push('');

  return out.join('\n');
}
