import type { FloorResult } from './floors.js';
import { renderRowsTable } from './report.js';
import { buildRows, type Row, type RowCounts } from './rows.js';

/** The part of a per-fixture report.json (written by cli.ts --json) that the combiner needs. */
export interface FixtureReportJson {
  counts: RowCounts[];
  scannerVersions?: string[];
  fixture?: { name: string; kind: string; language: string; split: string | null };
}

export interface ModuleInput {
  moduleId: string;
  /** Reports found for this module; empty when the module script produced none. */
  reports: FixtureReportJson[];
  /** Plain-language reason when the module's script failed or could not run. */
  failure?: string;
}

export interface CombinedResults {
  generatedAt: string;
  modules: { moduleId: string; fixtures: string[]; scannerVersions: string[]; failure: string | null }[];
  rows: Row[];
  floors: FloorResult | null;
}

export function combine(inputs: ModuleInput[], generatedAt: string, floors: FloorResult | null): CombinedResults {
  const counts: RowCounts[] = [];
  const modules = inputs.map((m) => {
    // Each module script only scans its own module, so keep only that module's cells.
    for (const r of m.reports) counts.push(...r.counts.filter((c) => c.moduleId === m.moduleId));
    return {
      moduleId: m.moduleId,
      fixtures: m.reports.map((r) => r.fixture?.name ?? '?').sort(),
      scannerVersions: [...new Set(m.reports.flatMap((r) => r.scannerVersions ?? []))].sort(),
      failure: m.failure ?? (m.reports.length === 0 ? 'no results produced' : null),
    };
  });
  return { generatedAt, modules, rows: buildRows(counts), floors };
}

export function renderCombinedMarkdown(c: CombinedResults): string {
  const out: string[] = ['# Accuracy, all modules (generated)', ''];
  out.push(`Generated: ${c.generatedAt}. Do not hand-edit.`, '');
  out.push(
    'Every row is one module (never mixed across modules). N is the denominator behind each figure: ' +
      'precision N = TP + FP, recall N = TP + FN. Intervals are 95% Wilson score intervals. ' +
      'Fixtures marked "default" had no split field and are treated as dev (rules may have been tuned on them), ' +
      'so these are not held-out numbers. A small N gives a wide interval; none of this means a scanned project is secure.',
    '',
  );
  out.push('## Modules run', '');
  for (const m of c.modules) {
    out.push(`- ${m.moduleId}: ${m.failure ? `NOT MEASURED (${m.failure})` : `${m.fixtures.length} fixture(s): ${m.fixtures.join(', ')}; ${m.scannerVersions.join(', ') || 'scanner version unknown'}`}`);
  }
  out.push('', '## Precision and recall', '');
  out.push(...renderRowsTable(c.rows), '');
  out.push('## Floors', '');
  if (!c.floors) out.push('No floors file was applied.');
  else {
    out.push(c.floors.passed ? 'PASS: no measured row is below its floor.' : 'FAIL:');
    for (const f of c.floors.failures) out.push(`- ${f}`);
    out.push('', '| Module | Scope | Metric | Floor | Measured | N | Status |', '|---|---|---|---|---|---|---|');
    for (const k of c.floors.checks) {
      out.push(`| ${k.moduleId} | ${k.scope} | ${k.metric} | ${k.floor ?? 'none'} | ${k.measured === null ? 'not measured' : k.measured.toFixed(2)} | ${k.n ?? '-'} | ${k.status} |`);
    }
  }
  out.push('');
  return out.join('\n');
}
