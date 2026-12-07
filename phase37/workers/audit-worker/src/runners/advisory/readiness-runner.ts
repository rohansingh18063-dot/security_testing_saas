import type { ModuleRunner } from '../../runner.js';

/**
 * Module 21 (production readiness) has nothing to scan: its verdict is DERIVED from the other modules' check results
 * by the API finish hook 'readiness-verdict' (order 25), after every module has finished. This runner exists only so
 * module 21 can be selected in a plan without falling back to the 'not built yet' placeholder.
 *
 * 'completed' here means "selected and nothing to run", NOT "ready". The verdict and its caveats live in
 * readiness_verdicts and are shown by the readiness endpoint.
 */
export const readinessRunner: ModuleRunner = {
  moduleId: '21',
  run: async () => ({
    outcome: 'completed',
    summary: { derivedAtFinish: true, note: 'Verdict is computed by the API when the audit finishes.' },
  }),
};
