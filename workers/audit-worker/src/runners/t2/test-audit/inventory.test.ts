// WRITTEN, NOT RUN. The code strings below are parsed as TEXT only; nothing here executes them.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeJsTestSource, analyzePyTestSource, classifyTestFile, collectTestInventory, inventoryFindings, NO_TESTS_RULE_ID } from './inventory.js';
import { testAuditPrePass } from './runner.js';

describe('classifyTestFile', () => {
  it('recognises JS, Python and other-language tests', () => {
    expect(classifyTestFile('src/a.test.ts')).toBe('javascript');
    expect(classifyTestFile('src/a.spec.jsx')).toBe('javascript');
    expect(classifyTestFile('src/__tests__/helper.ts')).toBe('javascript');
    expect(classifyTestFile('pkg/test_x.py')).toBe('python');
    expect(classifyTestFile('pkg/x_test.py')).toBe('python');
    expect(classifyTestFile('cmd/x_test.go')).toBe('other');
    expect(classifyTestFile('src/FooTest.java')).toBe('other');
  });
  it('rejects look-alikes', () => {
    for (const p of ['src/latest.ts', 'src/testing.ts', 'src/types.d.ts', 'src/__tests__/types.d.ts', 'src/attest.py']) {
      expect(classifyTestFile(p), p).toBeNull();
    }
  });
});

describe('analyzeJsTestSource', () => {
  it('counts tests, suites, skipped, focused and todo; ignores comments', () => {
    const src = [
      "describe('a', () => {",
      "  it('x', () => {});",
      "  it.skip('y', () => {});",
      "  xit('z', () => {});",
      "  it.only('w', () => {});",
      "  test.todo('later');",
      "  // it('commented out', () => {});",
      "  /* test('block commented', () => {}); */",
      "  test.each([[1],[2]])('rows %s', () => {});",
      '});',
      "xdescribe('skipped suite', () => {});",
    ].join('\n');
    expect(analyzeJsTestSource(src)).toEqual({ tests: 5, suites: 2, skipped: 3, focused: 1, todo: 1, expectedFailures: 0 });
  });
  it('does not count arrow params or calls inside expressions', () => {
    expect(analyzeJsTestSource('const r = items.map(it => it.id);\nfoo(test(1));').tests).toBe(0);
  });
});

describe('analyzePyTestSource', () => {
  it('counts tests, suites, skips and expected failures', () => {
    const src = [
      'class TestThing:',
      '    def test_a(self): pass',
      '    @pytest.mark.skip(reason="x")',
      '    def test_b(self): pass',
      '    @pytest.mark.xfail',
      '    async def test_c(self): pass',
      'def helper(): pass',
    ].join('\n');
    expect(analyzePyTestSource(src)).toEqual({ tests: 3, suites: 1, skipped: 1, focused: 0, todo: 0, expectedFailures: 1 });
  });
});

describe('inventoryFindings', () => {
  const inv = (over: Record<string, unknown> = {}) =>
    ({ files: [], testFilesTotal: 0, testFilesAnalysed: 0, sourceFiles: 4, totals: {}, coverageFiles: [], truncated: false, ...over }) as never;
  it('raises no-tests only with source files, a complete walk and zero test files', () => {
    const f = inventoryFindings(inv(), '1.0.0');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ ruleId: NO_TESTS_RULE_ID, moduleId: '12', severity: 'low', confidence: 'likely' });
    expect(inventoryFindings(inv({ truncated: true }), '1.0.0')).toEqual([]);
    expect(inventoryFindings(inv({ testFilesTotal: 1 }), '1.0.0')).toEqual([]);
    expect(inventoryFindings(inv({ sourceFiles: 0 }), '1.0.0')).toEqual([]);
  });
});

describe('collectTestInventory + prePass (filesystem)', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 't2-inv-test-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('inventories files, reads coverage, and states that no tests were executed', async () => {
    await mkdir(join(root, 'src'));
    await mkdir(join(root, 'coverage'));
    await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1;');
    await writeFile(join(root, 'src', 'a.test.ts'), "it('x', () => {});\nit.skip('y', () => {});\n");
    await writeFile(join(root, 'coverage', 'lcov.info'), 'SF:src/a.ts\nLF:10\nLH:7\nBRF:4\nBRH:2\nend_of_record\n');
    const inv = await collectTestInventory(root);
    expect(inv.testFilesTotal).toBe(1);
    expect(inv.totals).toMatchObject({ tests: 2, skipped: 1 });
    expect(inv.sourceFiles).toBe(1);
    const pre = await testAuditPrePass({} as never, root);
    expect(pre.findings).toEqual([]);
    expect(pre.summary).toMatchObject({
      testsExecuted: false,
      coverage: { status: 'imported', linePct: 70, branchPct: 50, verified: false, source: 'committed_report' },
      inventory: { approximate: true, testCases: 2, skipped: 1 },
    });
  });

  it('a read cap marks everything truncated and suppresses the no-tests claim', async () => {
    await writeFile(join(root, 'a.test.ts'), 'x'.repeat(100));
    await writeFile(join(root, 'b.ts'), '');
    const inv = await collectTestInventory(root, { maxEntries: 100, maxDepth: 5, maxTestFilesRead: 5, maxFileBytes: 10, maxTotalBytes: 1000 });
    expect(inv.truncated).toBe(true);
    expect(inv.testFilesAnalysed).toBe(0);
  });
});
