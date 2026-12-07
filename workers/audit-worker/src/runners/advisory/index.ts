import type { ModuleRunner } from '../../runner.js';
import { createAdvisoryRunner } from './advisory-runner.js';
import { readinessRunner } from './readiness-runner.js';

export { createAdvisoryRunner, SIGNAL_CAP } from './advisory-runner.js';
export type { AdvisoryApiMethods, AdvisoryRunnerDeps } from './advisory-runner.js';
export { readinessRunner } from './readiness-runner.js';

/**
 * Registration for runners/index.ts (integrator):
 *   for (const r of advisoryRunners) registry.set(r.moduleId, r);
 */
export const advisoryRunners: ModuleRunner[] = [
  createAdvisoryRunner('14'),
  createAdvisoryRunner('17'),
  createAdvisoryRunner('18'),
  readinessRunner,
];
