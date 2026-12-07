// Phase 2 planned checks for workstream C (modules 03 and 04), same shape as MODULE_CHECKS in checks.ts.
// The integrator merges this object into MODULE_CHECKS together with MODULE_CHECKS_PHASE2_B.
import type { ModulePlannedCheck } from './checks.js';

const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const MODULE_CHECKS_PHASE2_C: Record<string, ModulePlannedCheck[]> = {
  // API discovery (module 03): the inventory is the module's job, so it is mandatory.
  '03': [c('03', 'api_inventory', 'API endpoint inventory', true)],
  // Database static (module 04): optional, most projects have no schema file the parsers understand.
  '04': [c('04', 'db_schema_extract', 'Database schema extraction', false)],
};
