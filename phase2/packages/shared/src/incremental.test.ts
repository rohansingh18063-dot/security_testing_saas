import { describe, expect, it } from 'vitest';
import {
  INCREMENTAL_MODULES,
  decideScanMode,
  mergeIncrementalFindings,
  supportsIncremental,
} from './incremental.js';

describe('INCREMENTAL_MODULES', () => {
  it('lists only module 01 as incremental', () => {
    expect(Object.entries(INCREMENTAL_MODULES).filter(([, v]) => v)).toEqual([['01', true]]);
  });

  it('any module not listed (including prototype keys) always runs fully', () => {
    for (const id of ['05', '06', '13', '03', '04', '09', '10', '99', '', 'constructor', '__proto__', 'toString']) {
      expect(supportsIncremental(id)).toBe(false);
    }
    expect(supportsIncremental('01')).toBe(true);
  });
});

describe('decideScanMode', () => {
  const ok = {
    moduleId: '01',
    hasPreviousAssessedRun: true,
    hasBothManifests: true,
    rulesOrScannerChanged: false,
    forceFull: false,
  };
  it('is incremental only when everything is in order', () => {
    expect(decideScanMode(ok)).toEqual({ mode: 'incremental', reason: 'eligible' });
  });
  it.each([
    [{ moduleId: '05' }, 'module_not_incremental'],
    [{ forceFull: true }, 'full_scan_requested'],
    [{ hasPreviousAssessedRun: false }, 'no_previous_assessed_run'],
    [{ hasBothManifests: false }, 'no_file_manifest'],
    [{ rulesOrScannerChanged: true }, 'rules_or_scanner_changed'],
  ])('falls back to a full scan for %j', (patch, reason) => {
    expect(decideScanMode({ ...ok, ...patch })).toEqual({ mode: 'full', reason });
  });
});

describe('mergeIncrementalFindings', () => {
  type F = { filePath: string | null; line: number; ruleId: string };
  const f = (filePath: string | null, line: number, ruleId = 'r'): F => ({ filePath, line, ruleId });

  it('carries over findings of untouched files and replaces those of changed or removed files', () => {
    const previous = [f('a', 1), f('b', 2), f('c', 3)];
    const fresh = [f('b', 5)];
    const out = mergeIncrementalFindings(previous, fresh, new Set(['b', 'c']));
    expect(out).toEqual([f('a', 1), f('b', 5)]);
  });

  it('does not carry over findings without a file path', () => {
    expect(mergeIncrementalFindings([f(null, 0)], [], new Set())).toEqual([]);
  });

  it('is deterministic regardless of input order', () => {
    const p = [f('b', 1), f('a', 2)];
    expect(mergeIncrementalFindings(p, [], new Set())).toEqual(mergeIncrementalFindings([...p].reverse(), [], new Set()));
  });
});
