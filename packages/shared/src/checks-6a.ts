// Planned checks for modules 14, 17, 18 and 21 (builder 6a), in the MODULE_CHECKS shape of checks.ts.
// The integrator spreads this into MODULE_CHECKS (see integration/6a-advisory-modules.md).
//
// All advisory checks are mandatory=false: they are evidence-based and most projects start with none, so they
// must not make every audit "partial". The readiness policy (module 21) decides what blocks; its built-in policy
// lists them as RECOMMENDED. The plan flag is a floor, so flipping one to true here would make it a blocker.
import type { ModulePlannedCheck } from './checks.js';

const c = (moduleId: string, checkId: string, name: string, mandatory: boolean): ModulePlannedCheck => ({
  moduleId,
  checkId,
  name,
  mandatory,
});

export const MODULE_CHECKS_6A: Record<string, ModulePlannedCheck[]> = {
  // Module 14: hypotheses only; this check can never be 'failed'.
  '14': [c('14', 'business_logic_hypotheses', 'Business-logic hypotheses reviewed', false)],
  // Module 17: backup evidence checklist (user-supplied evidence).
  '17': [
    c('17', 'backup_config_evidence', 'Backup configuration evidence', false),
    c('17', 'backup_restore_test_evidence', 'Restore test evidence', false),
    c('17', 'backup_rto_rpo_documented', 'Recovery targets documented', false),
  ],
  // Module 18: privacy evidence for review (not a compliance claim).
  '18': [
    c('18', 'privacy_data_flow_inventory', 'Personal-data flow inventory (from code signals)', false),
    c('18', 'privacy_user_attestations', 'Privacy attestations supplied', false),
  ],
  // Module 21 is DERIVED from the other modules' results at finish. It plans NO checks of its own: an empty list
  // (truthy) stops plannedChecksFor()/deriveModuleChecks() from adding the generic MANDATORY '21_module' check,
  // which would otherwise make module 21 look "not assessed" at coverage time (hook 20 runs before the verdict).
  '21': [],
};
