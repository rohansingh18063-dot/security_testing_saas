import type { ModuleRunner } from '../../runner.js';
import { createT2Runner, type T2RunnerDeps } from './semgrep-runner.js';
import { testAuditPrePass } from './test-audit/runner.js';
import type { T2ModuleSpec } from './types.js';

/**
 * The five T2 module specs. Rule folders are under RULES_DIR (default ./rules/semgrep):
 *   auth/ errors/ reliability/ ai-security/ test-audit/
 * Findings in test paths are dropped for 02/11/19/20 (test code is not production behaviour) and kept for 12.
 */
export const T2_SPECS: Record<'02' | '11' | '19' | '20' | '12', T2ModuleSpec> = {
  '02': { moduleId: '02', rulesSubdir: 'auth', keepTestPaths: false, label: 'authn-authz' },
  '11': { moduleId: '11', rulesSubdir: 'errors', keepTestPaths: false, label: 'errors-logging' },
  '19': { moduleId: '19', rulesSubdir: 'reliability', keepTestPaths: false, label: 'reliability' },
  '20': { moduleId: '20', rulesSubdir: 'ai-security', keepTestPaths: false, label: 'ai-llm-security' },
  '12': { moduleId: '12', rulesSubdir: 'test-audit', keepTestPaths: true, label: 'test-audit', prePass: testAuditPrePass },
};

export function createT2Runners(overrides: Partial<T2RunnerDeps> = {}): ModuleRunner[] {
  return Object.values(T2_SPECS).map((spec) => createT2Runner(spec, overrides));
}

/** What the integrator registers in runners/index.ts (see integration note). */
export const authzRunner = createT2Runner(T2_SPECS['02']);
export const errorsLoggingRunner = createT2Runner(T2_SPECS['11']);
export const reliabilityRunner = createT2Runner(T2_SPECS['19']);
export const aiSecurityRunner = createT2Runner(T2_SPECS['20']);
export const testAuditRunner = createT2Runner(T2_SPECS['12']);
