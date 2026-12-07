import { T2_MODULE_CHECKS, type FindingDto, type SecurityFindingGroupDto } from '@audit/shared';
import type { ModuleSpec } from '../security-modules/security-modules.mapper';

/**
 * ModuleSpec entries for the generic findings list of SecurityModulesService (hub file: the integrator adds one
 * route per spec, e.g. GET /v1/security/authz, using these specs). Findings are grouped by RULE, with the rule's own
 * plain-language title as the label, because most T2 rules have no OWASP Top 10 mapping that would be honest to
 * apply (module 11/19/12 are about quality and reliability, module 20 uses the LLM Top 10).
 *
 * The single `checkId` here is only what the generic list shows. The full, honest check set (scope-aware, three
 * checks for module 12) comes from GET /v1/security/t2/:moduleId (t2-scope.service.ts).
 */
export function groupByRule(findings: FindingDto[]): SecurityFindingGroupDto[] {
  const groups = new Map<string, SecurityFindingGroupDto>();
  for (const f of findings) {
    const g = groups.get(f.ruleId);
    if (g) g.count += 1;
    else groups.set(f.ruleId, { key: f.ruleId, label: f.title, count: 1 });
  }
  // Largest groups first, then by key, so the order is stable.
  return [...groups.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'en'));
}

const first = (moduleId: keyof typeof T2_MODULE_CHECKS) => {
  const c = T2_MODULE_CHECKS[moduleId]![0]!;
  return { moduleId, checkId: c.checkId, checkName: c.name };
};

export const AUTHZ_SPEC: ModuleSpec = {
  ...first('02'),
  incompleteReason: 'The authentication and authorization check did not complete for this audit',
  group: groupByRule,
};
export const ERRORS_LOGGING_SPEC: ModuleSpec = {
  ...first('11'),
  incompleteReason: 'The error handling and logging check did not complete for this audit',
  group: groupByRule,
};
export const RELIABILITY_SPEC: ModuleSpec = {
  ...first('19'),
  incompleteReason: 'The reliability check did not complete for this audit',
  group: groupByRule,
};
export const AI_SECURITY_SPEC: ModuleSpec = {
  ...first('20'),
  incompleteReason: 'The AI and LLM security check did not complete for this audit',
  group: groupByRule,
};
export const TEST_AUDIT_SPEC: ModuleSpec = {
  moduleId: '12',
  checkId: 'test_quality_static',
  checkName: 'Skipped, focused, empty and assertion-free tests',
  incompleteReason: 'The test audit did not complete for this audit',
  group: groupByRule,
};

export const T2_SPECS_BY_MODULE: Record<string, ModuleSpec> = {
  '02': AUTHZ_SPEC,
  '11': ERRORS_LOGGING_SPEC,
  '19': RELIABILITY_SPEC,
  '20': AI_SECURITY_SPEC,
  '12': TEST_AUDIT_SPEC,
};
