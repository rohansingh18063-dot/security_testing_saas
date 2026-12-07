// WRITTEN, NOT RUN.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importCoverage, parseCoberturaXml, parseIstanbulSummary, parseLcov } from './coverage-import.js';

describe('parsers', () => {
  it('lcov sums LF/LH across files and computes branch rate', () => {
    expect(parseLcov('SF:a\nLF:10\nLH:5\nBRF:2\nBRH:1\nend_of_record\nSF:b\nLF:10\nLH:10\nend_of_record')).toEqual({ linePct: 75, branchPct: 50 });
  });
  it('lcov with no line data is null (never 0 or a guess)', () => {
    expect(parseLcov('SF:a\nend_of_record')).toBeNull();
    expect(parseLcov('LF:3\nLH:9')).toBeNull(); // hit > found is nonsense
  });
  it('istanbul json-summary reads total.lines.pct', () => {
    expect(parseIstanbulSummary(JSON.stringify({ total: { lines: { pct: 81.25 }, branches: { pct: 60 } } }))).toEqual({ linePct: 81.3, branchPct: 60 });
    expect(parseIstanbulSummary(JSON.stringify({ total: { lines: { pct: 'Unknown' } } }))).toBeNull();
    expect(parseIstanbulSummary('not json')).toBeNull();
    expect(parseIstanbulSummary(JSON.stringify({ total: { lines: { pct: 140 } } }))).toBeNull();
  });
  it('cobertura reads the root line-rate fraction', () => {
    expect(parseCoberturaXml('<?xml version="1.0"?><coverage line-rate="0.85" branch-rate="0.5" version="1"></coverage>')).toEqual({ linePct: 85, branchPct: 50 });
    expect(parseCoberturaXml('<report></report>')).toBeNull();
  });
});

describe('importCoverage', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 't2-covimp-test-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('none found', async () => {
    expect(await importCoverage(root, [])).toEqual({ status: 'none_found' });
  });
  it('an imported figure is always unverified and labelled as the repository report', async () => {
    await writeFile(join(root, 'lcov.info'), 'LF:4\nLH:3\n');
    expect(await importCoverage(root, ['lcov.info'])).toMatchObject({ status: 'imported', linePct: 75, verified: false, source: 'committed_report' });
  });
  it('invalid content is unparseable, not a number', async () => {
    await writeFile(join(root, 'lcov.info'), 'garbage');
    expect(await importCoverage(root, ['lcov.info'])).toMatchObject({ status: 'unparseable', reason: 'invalid_content' });
  });
  it('.coverage (python sqlite) is recognised but not parsed', async () => {
    expect(await importCoverage(root, ['.coverage'])).toMatchObject({ status: 'unparseable', format: 'python_coverage_db', reason: 'unsupported_format' });
  });
  it('falls through to a later file when the preferred one does not parse', async () => {
    await writeFile(join(root, 'lcov.info'), 'garbage');
    await writeFile(join(root, 'coverage-summary.json'), JSON.stringify({ total: { lines: { pct: 50 } } }));
    expect(await importCoverage(root, ['lcov.info', 'coverage-summary.json'])).toMatchObject({ status: 'imported', format: 'istanbul_json_summary', linePct: 50 });
  });
});
