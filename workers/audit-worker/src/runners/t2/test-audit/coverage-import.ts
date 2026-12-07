import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Module 12: coverage report IMPORT (placeholder-grade parsing).
 *
 * What this is: reading a coverage report the customer COMMITTED to the repository (lcov.info,
 * coverage-summary.json, a Cobertura coverage.xml) and showing its headline figure.
 * What this is not: a measurement. We did not run the tests, so the number is the repository's own claim. It is
 * always returned with verified:false and source:'committed_report'; the UI must say "reported by the repository,
 * not measured by this audit". Measuring coverage means running the customer's test suite = Phase 4 (gated).
 *
 * TODO(verify on first real reports): the three formats below follow the commonly documented layouts
 * (lcov LF/LH/BRF/BRH records; istanbul json-summary total.lines.pct; Cobertura root line-rate/branch-rate as a
 * 0..1 fraction). Real-world variants (merged reports, other tools) are not covered. Anything that does not parse
 * cleanly becomes status 'unparseable', never a guessed number.
 */

export const COVERAGE_MAX_BYTES = 5 * 1024 * 1024;

export type CoverageFormat = 'lcov' | 'istanbul_json_summary' | 'cobertura_xml' | 'python_coverage_db';

export type CoverageImport =
  | { status: 'none_found' }
  | { status: 'unparseable'; format: CoverageFormat | 'unknown'; file: string; reason: 'unsupported_format' | 'too_large' | 'unreadable' | 'invalid_content' }
  | {
      status: 'imported';
      format: CoverageFormat;
      file: string;
      linePct: number;
      branchPct: number | null;
      /** Always false: the figure comes from a committed file, it was not measured by this audit. */
      verified: false;
      source: 'committed_report';
    };

function pct(hit: number, found: number): number | null {
  if (!Number.isFinite(hit) || !Number.isFinite(found) || found <= 0 || hit < 0 || hit > found) return null;
  return Math.round((hit / found) * 1000) / 10;
}

function validPct(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
}

export function parseLcov(text: string): { linePct: number; branchPct: number | null } | null {
  let lf = 0;
  let lh = 0;
  let brf = 0;
  let brh = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('LF:')) lf += Number(line.slice(3));
    else if (line.startsWith('LH:')) lh += Number(line.slice(3));
    else if (line.startsWith('BRF:')) brf += Number(line.slice(4));
    else if (line.startsWith('BRH:')) brh += Number(line.slice(4));
  }
  const linePct = pct(lh, lf);
  return linePct === null ? null : { linePct, branchPct: pct(brh, brf) };
}

export function parseIstanbulSummary(text: string): { linePct: number; branchPct: number | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const total = (parsed as { total?: { lines?: { pct?: unknown }; branches?: { pct?: unknown } } } | null)?.total;
  const linePct = validPct(total?.lines?.pct);
  return linePct === null ? null : { linePct, branchPct: validPct(total?.branches?.pct) };
}

export function parseCoberturaXml(text: string): { linePct: number; branchPct: number | null } | null {
  // Only the root <coverage ...> start tag is read (no XML parser, no entity expansion, nothing executed).
  const root = /<coverage\b[^>]*>/.exec(text.slice(0, 4096))?.[0];
  if (!root) return null;
  const attr = (name: string): number | null => {
    const m = new RegExp(`\\b${name}="([0-9.]+)"`).exec(root);
    return m ? Number(m[1]) : null;
  };
  const line = attr('line-rate');
  const branch = attr('branch-rate');
  const linePct = line === null ? null : validPct(line * 100);
  return linePct === null ? null : { linePct, branchPct: branch === null ? null : validPct(branch * 100) };
}

function formatOf(file: string): CoverageFormat | null {
  const base = file.slice(file.lastIndexOf('/') + 1);
  if (base === 'lcov.info') return 'lcov';
  if (base === 'coverage-summary.json') return 'istanbul_json_summary';
  if (base === 'coverage.xml' || base === 'cobertura-coverage.xml') return 'cobertura_xml';
  if (base === '.coverage') return 'python_coverage_db';
  return null;
}

/** Preference order: formats that carry both line and branch figures first. */
const PREFERENCE: CoverageFormat[] = ['lcov', 'istanbul_json_summary', 'cobertura_xml', 'python_coverage_db'];

/**
 * Imports the best candidate among `relPaths` (relative to `root`). Stops at the first that parses; if none parses
 * the result reports the first failure so the UI can say why. Files are read with a size cap, never executed.
 */
export async function importCoverage(root: string, relPaths: string[]): Promise<CoverageImport> {
  if (relPaths.length === 0) return { status: 'none_found' };
  const ordered = [...relPaths].sort(
    (a, b) => PREFERENCE.indexOf(formatOf(a) ?? 'python_coverage_db') - PREFERENCE.indexOf(formatOf(b) ?? 'python_coverage_db') || a.localeCompare(b),
  );
  let firstFailure: CoverageImport | null = null;
  for (const file of ordered) {
    const format = formatOf(file);
    if (format === null) continue;
    if (format === 'python_coverage_db') {
      // .coverage is a SQLite database: not parsed here (placeholder).
      firstFailure ??= { status: 'unparseable', format, file, reason: 'unsupported_format' };
      continue;
    }
    let text: string;
    try {
      if ((await stat(join(root, file))).size > COVERAGE_MAX_BYTES) {
        firstFailure ??= { status: 'unparseable', format, file, reason: 'too_large' };
        continue;
      }
      text = await readFile(join(root, file), 'utf8');
    } catch {
      firstFailure ??= { status: 'unparseable', format, file, reason: 'unreadable' };
      continue;
    }
    const r = format === 'lcov' ? parseLcov(text) : format === 'istanbul_json_summary' ? parseIstanbulSummary(text) : parseCoberturaXml(text);
    if (r) {
      return { status: 'imported', format, file, linePct: r.linePct, branchPct: r.branchPct, verified: false, source: 'committed_report' };
    }
    firstFailure ??= { status: 'unparseable', format, file, reason: 'invalid_content' };
  }
  return firstFailure ?? { status: 'none_found' };
}
