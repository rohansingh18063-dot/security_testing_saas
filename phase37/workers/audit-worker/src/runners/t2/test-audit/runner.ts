import type { ModuleRunContext } from '../../../runner.js';
import type { T2PrePassResult } from '../types.js';
import { importCoverage } from './coverage-import.js';
import { collectTestInventory, inventoryFindings } from './inventory.js';

/** Version of the inventory logic (recorded as the scannerVersion of the 'audit-t2-static' findings). */
export const T2_STATIC_SCANNER_VERSION = '1.0.0';

/**
 * Module 12 pre-pass: static test inventory plus committed-coverage import. The semgrep test-audit rules (skipped,
 * focused, empty, no assertion) run afterwards in the shared T2 runner. Nothing from the customer's repository is
 * executed. The summary carries counts and file paths only, never test source text.
 */
export async function testAuditPrePass(_ctx: ModuleRunContext, workspaceDir: string): Promise<T2PrePassResult> {
  const inv = await collectTestInventory(workspaceDir);
  const coverage = await importCoverage(workspaceDir, inv.coverageFiles);
  const byKind = { javascript: 0, python: 0, other: 0 };
  for (const f of inv.files) byKind[f.kind] += 1;

  return {
    scanner: 'audit-t2-static',
    scannerVersion: T2_STATIC_SCANNER_VERSION,
    findings: inventoryFindings(inv, T2_STATIC_SCANNER_VERSION),
    summary: {
      inventory: {
        // Approximate, line-based counts; see inventory.ts. Lower bounds when truncated.
        approximate: true,
        truncated: inv.truncated,
        testFiles: inv.testFilesTotal,
        testFilesAnalysed: inv.testFilesAnalysed,
        testFilesByKind: byKind,
        sourceFiles: inv.sourceFiles,
        testCases: inv.totals.tests,
        suites: inv.totals.suites,
        skipped: inv.totals.skipped,
        focused: inv.totals.focused,
        todo: inv.totals.todo,
        expectedFailures: inv.totals.expectedFailures,
        // Paths of the 20 files with the most skipped/focused tests, for the "where" column. No contents.
        worstFiles: inv.files
          .filter((f) => f.skipped + f.focused > 0)
          .sort((a, b) => b.skipped + b.focused - (a.skipped + a.focused) || a.path.localeCompare(b.path))
          .slice(0, 20)
          .map((f) => ({ path: f.path, skipped: f.skipped, focused: f.focused })),
      },
      // Coverage figure, if any, is the repository's own claim. verified is always false (see coverage-import.ts).
      coverage,
      testsExecuted: false, // execution of customer tests is Phase 4 and gated; stated explicitly for the UI
    },
  };
}
