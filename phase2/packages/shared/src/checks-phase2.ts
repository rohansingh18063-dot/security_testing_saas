// Phase 2 planned checks for workstream B (modules 09 and 10), same shape as MODULE_CHECKS in checks.ts.
// The integrator merges this object into MODULE_CHECKS (see phase2/integration/b1-shared-architecture.md).
// Workstream C adds its own entries ('03', '04') in the same file name; the integrator combines them.
import type { ModulePlannedCheck } from './checks.js';

const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const MODULE_CHECKS_PHASE2_B: Record<string, ModulePlannedCheck[]> = {
  // Code quality (module 09). Circular-dependency detection is optional: unsupported languages must not block "ready".
  '09': [
    c('09', 'quality_circular_deps', 'Circular dependencies', false),
    c('09', 'quality_metrics', 'Code size and complexity metrics', true),
  ],
  // Architecture (module 10). The graph is an inventory, so the single check is mandatory for module coverage.
  '10': [c('10', 'arch_graph', 'Architecture graph', true)],
};
