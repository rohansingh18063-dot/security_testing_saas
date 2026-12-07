import type { ModuleRunner } from '../../runner.js';
import { createFrontendLiveRunner, createLoadRunner, createRuntimeRunner } from './live-runners.js';

export * from './live-api.js';
export * from './live-config.js';
export * from './live-container.js';
export * from './live-runners.js';
export * from './live-session.js';
export * from './live-tools.js';

/**
 * Registration for runners/index.ts (integrator):
 *   for (const [id, r] of createLiveRunners()) registry.set(id, r);
 * Registering them is harmless while FEATURE_LIVE_SCAN_ENABLED=false: every run then returns 'not_assessed'
 * (reason feature_disabled) before any API call or container start.
 */
export function createLiveRunners(): Map<string, ModuleRunner> {
  return new Map<string, ModuleRunner>([
    ['07', createRuntimeRunner()],
    ['15', createFrontendLiveRunner()],
    ['08', createLoadRunner()],
  ]);
}
