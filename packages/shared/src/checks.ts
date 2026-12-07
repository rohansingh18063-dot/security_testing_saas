import { T2_MODULE_CHECKS } from './checks-3d.js';
import { MODULE_CHECKS_5B } from './checks-5b.js';
import { MODULE_CHECKS_6A } from './checks-6a.js';

// Planned checks per module (Doc 09 section 3, Doc 10 section 5.5).
// Coverage is computed over these: every planned check of every module in an audit plan must end with exactly
// one outcome row. A module that did not run makes its checks 'not_assessed' (never 'passed').
//
export interface ModulePlannedCheck {
  moduleId: string;
  checkId: string;
  name: string;
  /** Mandatory checks must be assessed before a score of 100 / "ready" is possible. */
  mandatory: boolean;
}

const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const MODULE_CHECKS: Record<string, ModulePlannedCheck[]> = {
  // Secrets (module 06)
  '06': [
    c('06', 'secrets_in_files', 'Secrets in files', true),
    c('06', 'secrets_in_git_history', 'Secrets in git history', false),
  ],
  // Dependencies (module 05)
  '05': [
    c('05', 'lockfiles', 'Lockfiles present', true),
    c('05', 'dependency_inventory', 'Dependency inventory', true),
    c('05', 'known_vulnerabilities', 'Known vulnerabilities', true),
    c('05', 'licenses', 'Licences', false),
  ],
  // Application security (module 01)
  '01': [c('01', 'appsec_static_rules', 'Static code analysis rules', true)],
  // Infrastructure (module 13)
  '13': [c('13', 'infra_misconfig', 'Infrastructure misconfiguration', true)],
  // Phase 2. Code quality (module 09). Circular-dependency detection is optional: unsupported languages must not block "ready".
  '09': [
    c('09', 'quality_circular_deps', 'Circular dependencies', false),
    c('09', 'quality_metrics', 'Code size and complexity metrics', true),
  ],
  // Architecture (module 10). The graph is an inventory, so the single check is mandatory for module coverage.
  '10': [c('10', 'arch_graph', 'Architecture graph', true)],
  // API discovery (module 03): the inventory is the module's job, so it is mandatory.
  '03': [c('03', 'api_inventory', 'API endpoint inventory', true)],
  // Database static (module 04): optional, most projects have no schema file the parsers understand.
  '04': [c('04', 'db_schema_extract', 'Database schema extraction', false)],
  // Phase 3-7 modules, staged in their own files (type-only imports back to this file, so no runtime cycle).
  // 02, 11, 19, 20, 12 (T2 static; 12 gets the three Mode B execute-mode ids appended below).
  ...T2_MODULE_CHECKS,
  // 07, 08 (live runtime/load) and 15 (live accessibility; module 15 has no static entry, so no concatenation).
  ...MODULE_CHECKS_5B,
  // 14, 17, 18 (advisory) and 21 (derived; deliberately an empty list, see checks-6a.ts).
  ...MODULE_CHECKS_6A,
};

// Module 12 execute-mode checks (Mode B, gated; outcomes from apps/api/src/sandbox/sandbox-checks.ts).
// Advisory unless run: all non-mandatory so a disabled Mode B never blocks "ready".
MODULE_CHECKS['12'] = [
  ...(MODULE_CHECKS['12'] ?? []),
  c('12', 'tests_executed', 'Tests executed in the sandbox', false),
  c('12', 'tests_pass', 'Executed tests pass', false),
  c('12', 'coverage_measured', 'Coverage measured by the sandbox run', false),
];

/** Id of the single generic check used for modules without a MODULE_CHECKS entry. */
export function genericCheckId(moduleId: string): string {
  return `${moduleId}_module`;
}

/**
 * Planned checks for the given modules, in input order, de-duplicated by module id.
 * A module without an entry in MODULE_CHECKS gets one generic, MANDATORY check '<moduleId>_module'
 * (strict, same as apps/api overview check-results.service genericCheckFor: a module that declared no checks
 * cannot be treated as optional, so if it did not run the audit is "partial").
 */
export function plannedChecksFor(moduleIds: readonly string[]): ModulePlannedCheck[] {
  const seen = new Set<string>();
  const out: ModulePlannedCheck[] = [];
  for (const id of moduleIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const known = MODULE_CHECKS[id];
    if (known) out.push(...known.map((k) => ({ ...k })));
    else out.push(c(id, genericCheckId(id), `Module ${id}`, true));
  }
  return out;
}
