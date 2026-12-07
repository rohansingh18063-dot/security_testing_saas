import { MODULE_REGISTRY } from '@audit/shared';
import type { ModuleRunner } from '../runner.js';
import { apiDiscoveryRunner } from './api-discovery.js';
import { appsecRunner } from './appsec.js';
import { architectureRunner } from './architecture.js';
import { dbStaticRunner } from './db-static.js';
import { qualityRunner } from './quality.js';
import { createDependenciesRunner } from './dependencies.js';
import { infraRunner } from './infra.js';
import { createSecretsRunner } from './secrets.js';
import { authzRunner, errorsLoggingRunner, reliabilityRunner, aiSecurityRunner, testAuditRunner } from './t2/index.js';
import { withBreadth } from './breadth/breadth-runner.js';
import { createLiveRunners } from './live/index.js';
import { advisoryRunners } from './advisory/index.js';

/**
 * Secrets (06), Dependencies (05), AppSec (01), Infrastructure (13), API discovery (03), Database static (04),
 * Code quality (09) and Architecture (10) have runners. Every other module falls back to the
 * honest 'not_assessed' placeholder below. Later sprints register further runners here.
 */
export const registry = new Map<string, ModuleRunner>();
registry.set('06', createSecretsRunner());
registry.set('05', createDependenciesRunner());
registry.set('01', appsecRunner);
registry.set('13', infraRunner);
registry.set('03', apiDiscoveryRunner);
registry.set('04', dbStaticRunner);
registry.set('09', qualityRunner);
registry.set('10', architectureRunner);

// Phase 3d T2 modules (static Semgrep + evidence). 02, 11 and 19 are wrapped so Java/Go breadth findings (6b) are
// posted into the right module; 20 and 12 have no breadth bucket.
registry.set('02', withBreadth(authzRunner, '02'));
registry.set('11', withBreadth(errorsLoggingRunner, '11'));
registry.set('19', withBreadth(reliabilityRunner, '19'));
registry.set('20', aiSecurityRunner);
registry.set('12', testAuditRunner);

// Phase 5b live runners (07, 08, 15). Every run returns 'not_assessed' (feature_disabled) before any API call or
// container start while FEATURE_LIVE_SCAN_ENABLED is off, and the live guard refuses unverified targets.
for (const [id, r] of createLiveRunners()) registry.set(id, r);

// Phase 6a advisory runners (14, 17, 18, 21). They post signals only; the API derives outcomes, never 'pass' without evidence.
for (const r of advisoryRunners) registry.set(r.moduleId, r);

/**
 * Honest placeholder for a selected module with no scanner. It can only ever
 * report 'not_assessed'; it must never report 'completed' (Doc 09 honesty rule).
 */
export function fallbackRunner(moduleId: string): ModuleRunner {
  const phase = MODULE_REGISTRY.find((m) => m.id === moduleId)?.plannedPhase;
  const reason = phase === undefined ? 'Not built yet' : `Not built yet - planned for Phase ${phase}`;
  return {
    moduleId,
    run: async () => ({ outcome: 'not_assessed', reasonCode: 'module_not_implemented', reason }),
  };
}

export function getRunner(moduleId: string): ModuleRunner {
  return registry.get(moduleId) ?? fallbackRunner(moduleId);
}
