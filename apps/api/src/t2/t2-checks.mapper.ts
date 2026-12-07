import { T2_MODULE_CHECKS, TEST_AUDIT_INVENTORY_RULE_IDS, type CheckOutcome } from '@audit/shared';
import { moduleWideVerdict, type AuditModuleRowLite, type DerivedCheck } from '../overview/check-results.service';

/**
 * Honest check derivation for the T2 modules (02, 11, 19, 20, 12). Pure functions, no I/O.
 *
 * Why not the generic rule ("completed with findings = failed, completed without = passed")?
 * - "passed" must mean "no issues found in the ASSESSED scope". When part of the project's code is in a language the
 *   rules do not cover (summary.unassessedLanguages), or the scanner could not fully analyse some files, a clean
 *   result is NOT a pass: the check becomes 'not_assessed' with a reason that names what was skipped.
 * - Module 12 has three checks that need different facts (inventory, rule pass, committed coverage report).
 * - A completed module whose result summary is missing or unreadable cannot state its scope: 'not_assessed'.
 * Failed stays failed even with partial coverage (a real finding exists); the reason then mentions what was skipped.
 *
 * Wiring (hub file, integrator): in check-results.service.ts deriveModuleChecks, call deriveT2Checks for module ids
 * in T2_MODULE_IDS and feed it ruleCounts from loadT2RuleCounts (t2-facts.ts). See integration note.
 */

const MAX_REASON_LEN = 500;

export interface T2AssessedSummary {
  languagesAssessed: string[];
  unassessedLanguages: string[];
  languageScanTruncated: boolean;
  scanErrorCount: number;
  hypothesisCount: number;
  inventory?: Record<string, unknown>;
  coverage?: Record<string, unknown>;
  aiAssist?: { status?: unknown; hints?: unknown };
}

const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** Defensive read of audit_modules.result_summary (worker-written JSON, treated as untrusted). Null = unusable. */
export function parseT2Summary(raw: unknown): T2AssessedSummary | null {
  const o = rec(raw);
  if (!o) return null;
  // The runner always writes these two lists. Their absence means the summary is not one of ours.
  if (!Array.isArray(o.languagesAssessed) || !Array.isArray(o.unassessedLanguages)) return null;
  return {
    languagesAssessed: strArr(o.languagesAssessed),
    unassessedLanguages: strArr(o.unassessedLanguages),
    languageScanTruncated: o.languageScanTruncated === true,
    scanErrorCount: num(o.scanErrorCount),
    hypothesisCount: num(o.hypothesisCount),
    inventory: rec(o.inventory),
    coverage: rec(o.coverage),
    aiAssist: rec(o.aiAssist),
  };
}

const clip = (s: string): string => (s.length > MAX_REASON_LEN ? s.slice(0, MAX_REASON_LEN) : s);
const list = (xs: string[]): string => xs.join(', ');

type Verdict = Pick<DerivedCheck, 'outcome' | 'reasonCode' | 'reason'>;

/** Scope sentence used in reasons. Never says "secure". */
export function scopeSentence(s: T2AssessedSummary): string {
  const assessed = s.languagesAssessed.length > 0 ? list(s.languagesAssessed) : 'the supported languages';
  const skipped = s.unassessedLanguages.length > 0 ? ` Not assessed: ${list(s.unassessedLanguages)}.` : '';
  return `Looked at ${assessed} code only.${skipped}`;
}

/** Verdict of a rule-based check given how many findings it produced. */
function ruleCheckVerdict(count: number, s: T2AssessedSummary): Verdict {
  if (count > 0) {
    return {
      outcome: 'failed',
      reasonCode: null,
      reason: s.unassessedLanguages.length > 0 ? clip(scopeSentence(s)) : null,
    };
  }
  if (s.scanErrorCount > 0) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'scan_errors',
      reason: clip(`The scanner could not fully analyse ${s.scanErrorCount} file(s), so a clean result would not be reliable. ${scopeSentence(s)}`),
    };
  }
  if (s.unassessedLanguages.length > 0) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'partial_language_coverage',
      reason: clip(`No issues found in the assessed scope, but part of the project is not covered. ${scopeSentence(s)}`),
    };
  }
  return {
    outcome: 'passed',
    reasonCode: 'assessed_scope_only',
    reason: clip(`No issues found in the assessed scope. ${scopeSentence(s)} This is not a statement that the code is secure.`),
  };
}

function coverageVerdict(s: T2AssessedSummary): Verdict {
  const c = s.coverage;
  const status = typeof c?.status === 'string' ? c.status : undefined;
  if (status === 'imported') {
    const file = typeof c?.file === 'string' ? c.file.slice(0, 200) : 'a report';
    const pct = typeof c?.linePct === 'number' ? `${c.linePct}% of lines` : 'a line figure';
    return {
      outcome: 'passed',
      reasonCode: 'reported_by_repository_unverified',
      reason: clip(`The repository reports ${pct} in ${file}. This audit did not run the tests and did not measure this figure.`),
    };
  }
  if (status === 'unparseable') {
    return { outcome: 'not_assessed', reasonCode: 'coverage_report_unreadable', reason: 'A coverage report was found but could not be read, so no figure is shown.' };
  }
  return { outcome: 'not_assessed', reasonCode: 'no_coverage_report', reason: 'No coverage report is committed in the repository. Measuring coverage means running the tests, which this audit does not do.' };
}

function inventoryVerdict(noTestsCount: number, s: T2AssessedSummary): Verdict {
  if (noTestsCount > 0) return { outcome: 'failed', reasonCode: 'no_test_files', reason: null };
  const inv = s.inventory;
  // Reviewer fix: a summary without an inventory block cannot support "passed" (no evidence was recorded).
  if (!inv) return { outcome: 'not_assessed', reasonCode: 'scope_unknown', reason: 'The module finished but did not record a test inventory.' };
  const files = num(inv?.testFiles);
  if (inv?.truncated === true) {
    // A truncated walk is a lower bound. Zero files on a truncated walk is not proof of anything.
    if (files === 0) {
      return { outcome: 'not_assessed', reasonCode: 'inventory_truncated', reason: 'The project is too large to list completely, so the test inventory is incomplete.' };
    }
    return { outcome: 'passed', reasonCode: 'inventory_truncated', reason: clip(`At least ${files} test file(s) found. The project is too large to list completely, so counts are lower bounds.`) };
  }
  return { outcome: 'passed', reasonCode: 'inventory_approximate', reason: clip(`About ${num(inv?.testCases)} test(s) in ${files} file(s), counted by pattern (approximate). Tests were not run.`) };
}

/**
 * Derived checks for one T2 module row. `ruleCounts` = finding count per rule id for this audit and module
 * (from the database, so it stays true even if the worker summary is wrong).
 */
export function deriveT2Checks(mod: AuditModuleRowLite, ruleCounts: Record<string, number>): DerivedCheck[] {
  const planned = T2_MODULE_CHECKS[mod.module_id];
  if (!planned) return [];
  const wide = moduleWideVerdict(mod);
  const summary = wide === null ? parseT2Summary(mod.result_summary) : null;
  const total = Object.values(ruleCounts).reduce((a, b) => a + b, 0);
  const noTests = TEST_AUDIT_INVENTORY_RULE_IDS.reduce((a, id) => a + (ruleCounts[id] ?? 0), 0);

  return planned.map((p): DerivedCheck => {
    let v: Verdict;
    if (wide !== null) {
      v = wide;
    } else if (summary === null) {
      // Completed but the scope cannot be stated: never 'passed', but real findings still count as failed.
      const n = mod.module_id === '12' && p.checkId === 'test_quality_static' ? total - noTests : p.checkId === 'test_inventory' ? noTests : total;
      v =
        n > 0 && p.checkId !== 'test_coverage_import'
          ? { outcome: 'failed', reasonCode: null, reason: null }
          : { outcome: 'not_assessed', reasonCode: 'scope_unknown', reason: 'The module finished but did not record which code it looked at.' };
    } else if (mod.module_id === '12') {
      if (p.checkId === 'test_inventory') v = inventoryVerdict(noTests, summary);
      else if (p.checkId === 'test_quality_static') v = ruleCheckVerdict(total - noTests, summary);
      else v = coverageVerdict(summary);
    } else {
      v = ruleCheckVerdict(total, summary);
    }
    return {
      moduleId: mod.module_id,
      checkId: p.checkId,
      name: p.name,
      mandatory: p.mandatory,
      outcome: v.outcome as CheckOutcome,
      reasonCode: v.reasonCode,
      reason: v.reason === null ? null : clip(v.reason),
    };
  });
}
