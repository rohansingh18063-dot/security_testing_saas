import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { NormalizedFinding } from '@audit/shared';
import { classifyFile } from '../language-coverage.js';

/**
 * Module 12 (Test audit, STATIC): inventory of the customer's tests. Reads test files, never runs them.
 * Running the suite belongs to Phase 4 and is gated (FEATURE_MODE_B_ENABLED, gate G4); nothing here executes
 * workspace code, spawns a process or installs anything.
 *
 * The counts are APPROXIMATE on purpose (line-based patterns, no parser): they are shown as "about N tests" and
 * are never used to claim coverage. Dynamically generated tests (loops, test.each rows) are counted once per call.
 *
 * The workspace is untrusted: bounded entries, depth, per-file and total bytes; symlinks are never followed.
 */

export const INVENTORY_LIMITS = {
  maxEntries: 50_000,
  maxDepth: 12,
  maxTestFilesRead: 5_000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
} as const;

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'venv', '.venv', 'site-packages', '__pycache__']);
export const COVERAGE_FILE_NAMES = new Set(['lcov.info', 'coverage-summary.json', 'coverage.xml', 'cobertura-coverage.xml', '.coverage']);

export type TestFileKind = 'javascript' | 'python' | 'other';

export interface TestFileStats {
  path: string;
  kind: TestFileKind;
  /** false when the file was recognised as a test file but not read (other language, too large, read cap). */
  analysed: boolean;
  tests: number;
  suites: number;
  skipped: number;
  focused: number;
  todo: number;
  expectedFailures: number;
}

export interface TestInventory {
  files: TestFileStats[];
  testFilesTotal: number;
  testFilesAnalysed: number;
  /** Non-test source files in supported languages (denominator for "any tests at all?"). */
  sourceFiles: number;
  totals: { tests: number; suites: number; skipped: number; focused: number; todo: number; expectedFailures: number };
  /** Recognised coverage report files (relative paths), best candidate first by name order. */
  coverageFiles: string[];
  /** A walk or read cap was hit: every number is a lower bound. */
  truncated: boolean;
}

/** Test-file classification from the relative path alone. Null = not a test file. */
export function classifyTestFile(relPath: string): TestFileKind | null {
  const p = relPath.replace(/\\/g, '/');
  const base = p.slice(p.lastIndexOf('/') + 1);
  if (/\.(test|spec)\.[cm]?[jt]sx?$/i.test(base)) return 'javascript';
  if (/(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/i.test(p) && !/\.d\.[cm]?ts$/.test(base)) return 'javascript';
  if (/^test_.+\.py$/i.test(base) || /_test\.py$/i.test(base) || base === 'tests.py') return 'python';
  // Recognised, not analysed: counted so "no tests" is never claimed for these projects.
  if (/_test\.go$/.test(base) || /(Test|Tests|IT)\.(java|kt)$/.test(base) || /_spec\.rb$/.test(base) || /Test\.php$/.test(base) || /Tests?\.cs$/.test(base)) {
    return 'other';
  }
  return null;
}

// ---------------------------------------------------------------- pure analysers (unit-tested)

function stripJsComments(text: string): string {
  // Not string-aware (approximation): block comments, then whole-line // comments.
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, '');
}

const JS_TEST_RE = /^[ \t]*(xit|xtest|fit|it|test)((?:\.[a-zA-Z]+)*)\s*[(`]/gm;
const JS_SUITE_RE = /^[ \t]*(describe|xdescribe|fdescribe|context|suite)((?:\.[a-zA-Z]+)*)\s*[(`]/gm;

export function analyzeJsTestSource(source: string): Omit<TestFileStats, 'path' | 'kind' | 'analysed'> {
  const text = stripJsComments(source);
  let tests = 0;
  let skipped = 0;
  let focused = 0;
  let todo = 0;
  for (const m of text.matchAll(JS_TEST_RE)) {
    const name = m[1]!;
    const mods = m[2] ?? '';
    if (mods.includes('.todo')) {
      todo += 1; // a todo has no body: it is a note, not a test
      continue;
    }
    tests += 1;
    if (name === 'xit' || name === 'xtest' || mods.includes('.skip')) skipped += 1;
    if (name === 'fit' || mods.includes('.only')) focused += 1;
  }
  let suites = 0;
  for (const m of text.matchAll(JS_SUITE_RE)) {
    suites += 1;
    const name = m[1]!;
    const mods = m[2] ?? '';
    // A skipped / focused suite affects every test inside it: counted once at suite level.
    if (name === 'xdescribe' || mods.includes('.skip')) skipped += 1;
    if (name === 'fdescribe' || mods.includes('.only')) focused += 1;
  }
  return { tests, suites, skipped, focused, todo, expectedFailures: 0 };
}

export function analyzePyTestSource(text: string): Omit<TestFileStats, 'path' | 'kind' | 'analysed'> {
  const tests = [...text.matchAll(/^[ \t]*(?:async[ \t]+)?def[ \t]+test\w*[ \t]*\(/gm)].length;
  const suites = [...text.matchAll(/^class[ \t]+Test\w*|^class[ \t]+\w+\([^)]*TestCase[^)]*\)/gm)].length;
  const skipped = [...text.matchAll(/^[ \t]*@(?:pytest\.mark\.(?:skip|skipif)|unittest\.skip(?:If|Unless)?)\b/gm)].length;
  const expectedFailures = [...text.matchAll(/^[ \t]*@(?:pytest\.mark\.xfail|unittest\.expectedFailure)\b/gm)].length;
  return { tests, suites, skipped, focused: 0, todo: 0, expectedFailures };
}

// ---------------------------------------------------------------- walk

export async function collectTestInventory(
  root: string,
  limits: { [K in keyof typeof INVENTORY_LIMITS]: number } = INVENTORY_LIMITS,
): Promise<TestInventory> {
  const files: TestFileStats[] = [];
  const coverageFiles: string[] = [];
  let sourceFiles = 0;
  let entries = 0;
  let truncated = false;
  let testFilesRead = 0;
  let bytesRead = 0;

  let level: Array<{ abs: string; rel: string }> = [{ abs: root, rel: '' }];
  for (let depth = 0; level.length > 0 && depth <= limits.maxDepth && !truncated; depth++) {
    const next: Array<{ abs: string; rel: string }> = [];
    for (const dir of level) {
      let dirents;
      try {
        dirents = await readdir(dir.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of dirents) {
        entries += 1;
        if (entries > limits.maxEntries) {
          truncated = true;
          break;
        }
        if (d.isSymbolicLink()) continue;
        const rel = dir.rel === '' ? d.name : `${dir.rel}/${d.name}`;
        const abs = join(dir.abs, d.name);
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push({ abs, rel });
          continue;
        }
        if (!d.isFile()) continue;
        if (COVERAGE_FILE_NAMES.has(d.name)) coverageFiles.push(rel);
        const kind = classifyTestFile(rel);
        if (kind === null) {
          if (classifyFile(d.name).supported) sourceFiles += 1;
          continue;
        }
        const empty = { tests: 0, suites: 0, skipped: 0, focused: 0, todo: 0, expectedFailures: 0 };
        if (kind === 'other') {
          files.push({ path: rel, kind, analysed: false, ...empty });
          continue;
        }
        // Read caps: reaching one makes every number a lower bound (reported via `truncated`).
        let size = Number.POSITIVE_INFINITY;
        try {
          size = (await stat(abs)).size;
        } catch {
          /* unreadable: treated as too large */
        }
        if (testFilesRead >= limits.maxTestFilesRead || size > limits.maxFileBytes || bytesRead + size > limits.maxTotalBytes) {
          truncated = true;
          files.push({ path: rel, kind, analysed: false, ...empty });
          continue;
        }
        try {
          const text = await readFile(abs, 'utf8');
          testFilesRead += 1;
          bytesRead += size;
          const a = kind === 'javascript' ? analyzeJsTestSource(text) : analyzePyTestSource(text);
          files.push({ path: rel, kind, analysed: true, ...a });
        } catch {
          files.push({ path: rel, kind, analysed: false, ...empty });
        }
      }
      if (truncated && entries > limits.maxEntries) break;
    }
    level = next;
  }
  if (level.length > 0) truncated = true;

  const totals = { tests: 0, suites: 0, skipped: 0, focused: 0, todo: 0, expectedFailures: 0 };
  for (const f of files) {
    totals.tests += f.tests;
    totals.suites += f.suites;
    totals.skipped += f.skipped;
    totals.focused += f.focused;
    totals.todo += f.todo;
    totals.expectedFailures += f.expectedFailures;
  }
  return {
    files,
    testFilesTotal: files.length,
    testFilesAnalysed: files.filter((f) => f.analysed).length,
    sourceFiles,
    totals,
    coverageFiles: coverageFiles.sort(),
    truncated,
  };
}

/** Rule id of the one finding the inventory itself raises (semgrep rules raise the rest). */
export const NO_TESTS_RULE_ID = 't2-test-none-found';

/**
 * Deterministic findings from the inventory. Currently one: supported-language source code and no test file of any
 * recognised kind. Never raised on a truncated walk (absence is not proven) and never when source count is zero.
 */
export function inventoryFindings(inv: TestInventory, scannerVersion: string): NormalizedFinding[] {
  if (inv.truncated || inv.testFilesTotal > 0 || inv.sourceFiles === 0) return [];
  return [
    {
      scanner: 'audit-t2-static',
      scannerVersion,
      ruleId: NO_TESTS_RULE_ID,
      moduleId: '12',
      title: 'No test files found',
      description:
        `${inv.sourceFiles} JavaScript, TypeScript or Python source files were found and no test file ` +
        '(for example *.test.js, *.spec.ts, test_*.py or a __tests__ folder). Tests kept in another repository or in ' +
        'a different naming scheme are not visible to this scan.',
      severity: 'low',
      confidence: 'likely',
    },
  ];
}
