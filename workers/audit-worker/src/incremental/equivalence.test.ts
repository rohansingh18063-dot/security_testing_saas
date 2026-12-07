import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decideScanMode, mergeIncrementalFindings, type SnapshotFileEntry } from '@audit/shared';
import { planChangedFiles } from './changed-files.js';

// Equivalence spec: targeted scan over changed files + carried-over findings of unchanged files
// must equal a full scan of the new snapshot. The "scanner" here is a FAKE, deterministic, per-file
// function over in-memory contents (no semgrep, no I/O). It proves the plumbing (planning, merging,
// removal and rename handling); that real semgrep behaves per-file is proven by the real-run procedure
// in phase2/docs/incremental-scans.md.

type Files = Record<string, string>;
interface F {
  filePath: string | null;
  line: number;
  ruleId: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const manifest = (files: Files): SnapshotFileEntry[] =>
  Object.entries(files).map(([path, c]) => ({ path, sha256: sha(c), size: c.length }));

/** Fake per-file rules: 'fake.eval' on lines containing eval(, 'fake.todo-auth' on lines with TODO-AUTH. */
function scanFile(path: string, content: string): F[] {
  const out: F[] = [];
  content.split('\n').forEach((text, i) => {
    if (text.includes('eval(')) out.push({ filePath: path, line: i + 1, ruleId: 'fake.eval' });
    if (text.includes('TODO-AUTH')) out.push({ filePath: path, line: i + 1, ruleId: 'fake.todo-auth' });
  });
  return out;
}
const scan = (files: Files, only?: readonly string[]): F[] =>
  Object.keys(files)
    .filter((p) => !only || only.includes(p))
    .flatMap((p) => scanFile(p, files[p]!));

const order = (a: F, b: F) =>
  (a.filePath! < b.filePath! ? -1 : a.filePath! > b.filePath! ? 1 : 0) || a.line - b.line || (a.ruleId < b.ruleId ? -1 : 1);
const sorted = (xs: F[]) => [...xs].sort(order);

const PREV: Files = {
  'src/a.ts': 'ok\neval(x)\n',
  'src/b.ts': 'TODO-AUTH\n',
  'src/c.ts': 'clean\n',
  'src/gone.ts': 'eval(y)\n',
  'src/old-name.ts': 'eval(z)\n', // will be renamed
  'src/keep.ts': 'eval(k)\nTODO-AUTH\n',
};
const NEXT: Files = {
  'src/a.ts': 'ok\nclean now\n', // changed: finding disappears
  'src/b.ts': 'TODO-AUTH\nmore\neval(q)\n', // changed: finding added
  'src/c.ts': 'clean\n', // unchanged
  'src/new.ts': 'eval(n)\n', // added
  'src/new-name.ts': 'eval(z)\n', // rename: removed + added
  'src/keep.ts': 'eval(k)\nTODO-AUTH\n', // unchanged, has findings to carry over
};

function incrementalFindings(prevFiles: Files, nextFiles: Files): { merged: F[]; scanned: string[] } {
  const plan = planChangedFiles(manifest(prevFiles), manifest(nextFiles), { maxChangedRatio: 1 });
  if (plan.mode !== 'targeted') throw new Error('expected a targeted plan');
  const previous = scan(prevFiles); // stands for the stored findings of the previous complete run
  const fresh = scan(nextFiles, plan.toScan); // the targeted scan reads only these files
  return { merged: mergeIncrementalFindings(previous, fresh, plan.changedOrRemoved), scanned: plan.toScan };
}

describe('incremental equals full (fake per-file scanner)', () => {
  it('matches the full scan for added, changed, removed, renamed and unchanged files', () => {
    const { merged, scanned } = incrementalFindings(PREV, NEXT);
    expect(sorted(merged)).toEqual(sorted(scan(NEXT)));
    // It really was targeted: unchanged files were not scanned.
    expect(scanned).toEqual(['src/a.ts', 'src/b.ts', 'src/new-name.ts', 'src/new.ts']);
  });

  it('drops findings of removed files and of the old name of a renamed file', () => {
    const { merged } = incrementalFindings(PREV, NEXT);
    expect(merged.some((f) => f.filePath === 'src/gone.ts' || f.filePath === 'src/old-name.ts')).toBe(false);
  });

  it('carries over findings of unchanged files without rescanning them', () => {
    const { merged } = incrementalFindings(PREV, NEXT);
    expect(merged.filter((f) => f.filePath === 'src/keep.ts')).toHaveLength(2);
  });

  it('identical snapshots: nothing is scanned and everything is carried over', () => {
    const plan = planChangedFiles(manifest(PREV), manifest(PREV));
    expect(plan.mode === 'targeted' && plan.toScan).toEqual([]);
    const { merged, scanned } = incrementalFindings(PREV, PREV);
    expect(scanned).toEqual([]);
    expect(sorted(merged)).toEqual(sorted(scan(PREV)));
  });

  it('is independent of manifest order', () => {
    const shuffled = manifest(NEXT).reverse();
    const a = planChangedFiles(manifest(PREV), manifest(NEXT), { maxChangedRatio: 1 });
    const b = planChangedFiles(manifest(PREV), shuffled, { maxChangedRatio: 1 });
    expect(a).toEqual(b);
  });

  it('previous findings without a file path are not carried over (documented rule)', () => {
    const plan = planChangedFiles(manifest(PREV), manifest(NEXT), { maxChangedRatio: 1 });
    if (plan.mode !== 'targeted') throw new Error('expected targeted');
    const merged = mergeIncrementalFindings(
      [...scan(PREV), { filePath: null, line: 0, ruleId: 'fake.global' }],
      scan(NEXT, plan.toScan),
      plan.changedOrRemoved,
    );
    expect(merged.some((f) => f.ruleId === 'fake.global')).toBe(false);
  });

  it('WHY cross-file modules are excluded: a rule that looks at another file breaks equivalence', () => {
    // Fake cross-file rule: a.ts is flagged when ANY file contains "SINK". Changing only b.ts changes a.ts's result.
    const crossScan = (files: Files, only?: readonly string[]): F[] => {
      const sink = Object.values(files).some((c) => c.includes('SINK'));
      return Object.keys(files)
        .filter((p) => p === 'a.ts' && (!only || only.includes(p)) && sink)
        .map((p) => ({ filePath: p, line: 1, ruleId: 'fake.cross' }));
    };
    const prev: Files = { 'a.ts': 'x', 'b.ts': 'y' };
    const next: Files = { 'a.ts': 'x', 'b.ts': 'SINK' };
    const plan = planChangedFiles(manifest(prev), manifest(next), { maxChangedRatio: 1 });
    if (plan.mode !== 'targeted') throw new Error('expected targeted');
    const merged = mergeIncrementalFindings(crossScan(prev), crossScan(next, plan.toScan), plan.changedOrRemoved);
    expect(sorted(merged)).not.toEqual(sorted(crossScan(next)));
    // The support table therefore lists only module 01 and the decision refuses everything else.
    expect(
      decideScanMode({
        moduleId: '05',
        hasPreviousAssessedRun: true,
        hasBothManifests: true,
        rulesOrScannerChanged: false,
        forceFull: false,
      }).mode,
    ).toBe('full');
  });
});

describe('planChangedFiles safe fallbacks', () => {
  it('goes full when too much changed', () => {
    const prev = manifest({ 'a.ts': '1', 'b.ts': '2' });
    const next = manifest({ 'a.ts': 'x', 'b.ts': 'y' });
    expect(planChangedFiles(prev, next)).toEqual({ mode: 'full', reason: 'too_many_changes' });
  });
  it('goes full for an empty new snapshot', () => {
    expect(planChangedFiles(manifest(PREV), [])).toEqual({ mode: 'full', reason: 'empty_snapshot' });
  });
  it('goes full above the file cap', () => {
    const next = manifest({ 'a.ts': 'x', 'b.ts': 'y', 'c.ts': 'z' });
    expect(planChangedFiles([], next, { maxTargets: 2, maxChangedRatio: 1 })).toEqual({
      mode: 'full',
      reason: 'too_many_files',
    });
  });
});
