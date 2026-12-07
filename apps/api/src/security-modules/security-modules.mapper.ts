import {
  APPSEC_CHECK_ID,
  INFRA_CHECK_ID,
  standardsForCwe,
  type FindingDto,
  type InfraResourceKind,
  type ModuleCheckDto,
  type SecurityFindingGroupDto,
} from '@audit/shared';
import type { CheckOutcome } from '@audit/shared';

// Row mapping, severity ordering and summaries are shared with the Secrets page; evidence for
// modules other than 06 goes through the generic scrubber inside toFindingDtos.
export {
  FINDING_COLUMNS,
  FINDING_ORDER,
  NO_AUDIT_CODE,
  NO_AUDIT_REASON,
  SEVERITY_COUNTS_SQL,
  cappedFindingsSql,
  sortFindings,
  summariesFromCounts,
  summarize,
  toFindingDtos,
} from '../security/security.mapper';
export type { FindingRow, ModuleStateRow, SeverityCountRow } from '../security/security.mapper';
import { NO_AUDIT_CODE, NO_AUDIT_REASON, type ModuleStateRow } from '../security/security.mapper';

export interface ModuleSpec {
  moduleId: string;
  checkId: string;
  checkName: string;
  /** Used when the module did not complete and no reason was recorded. */
  incompleteReason: string;
  group: (findings: FindingDto[]) => SecurityFindingGroupDto[];
}

/** Outcome of the module's single check from the module row. Never "passed" unless it completed. */
export function deriveModuleCheck(
  spec: Pick<ModuleSpec, 'checkId' | 'checkName' | 'incompleteReason'>,
  mod: ModuleStateRow,
  findingCount: number,
): ModuleCheckDto {
  const base = { checkId: spec.checkId, name: spec.checkName };
  if (mod.module_status === 'completed') {
    const outcome: CheckOutcome = findingCount === 0 ? 'passed' : 'failed';
    return { ...base, outcome, reasonCode: null, reason: null };
  }
  if (mod.module_status === 'error' || mod.module_status === 'not_applicable') {
    return { ...base, outcome: mod.module_status, reasonCode: mod.reason_code, reason: mod.reason };
  }
  // not_assessed, plus skipped / cancelled / pending / running (no verdict was produced).
  return {
    ...base,
    outcome: 'not_assessed',
    reasonCode: mod.reason_code,
    reason: mod.reason ?? spec.incompleteReason,
  };
}

export function noAuditCheck(spec: Pick<ModuleSpec, 'checkId' | 'checkName'>): ModuleCheckDto {
  return {
    checkId: spec.checkId,
    name: spec.checkName,
    outcome: 'not_assessed',
    reasonCode: NO_AUDIT_CODE,
    reason: NO_AUDIT_REASON,
  };
}

// ---------------------------------------------------------------- AppSec groups

const NO_CWE_KEY = 'none';

/**
 * Group by OWASP Top 10 (2021) category derived from the finding's CWE list. A finding is counted
 * once, under its first mapped category, so group counts add up to the total. A CWE without a
 * mapped category falls back to the raw CWE label (honest gap, never a guessed category); a finding
 * with no CWE goes to 'No CWE reported'. Ordered by category id, raw CWEs next, 'none' last.
 */
export function groupAppsec(findings: FindingDto[]): SecurityFindingGroupDto[] {
  const groups = new Map<string, SecurityFindingGroupDto>();
  for (const f of findings) {
    const { key, label } = appsecGroupOf(f.cwe);
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { key, label, count: 1 });
  }
  return [...groups.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key, 'en'));
}

function rank(key: string): number {
  if (/^A\d{2}$/.test(key)) return 0;
  return key === NO_CWE_KEY ? 2 : 1;
}

function appsecGroupOf(cwe: string[]): { key: string; label: string } {
  const owasp = standardsForCwe(cwe).owaspTop10; // sorted by category id
  const first = owasp[0];
  if (first !== undefined) return { key: first.slice(0, 3), label: first };
  const raw = cwe.map((c) => c.trim()).find((c) => c.length > 0);
  if (raw !== undefined) {
    const id = raw.replace(/^cwe[-_ ]?/i, '');
    return { key: `cwe-${id.toLowerCase()}`, label: `CWE-${id} (no OWASP Top 10 category mapped)` };
  }
  return { key: NO_CWE_KEY, label: 'No CWE reported' };
}

// ---------------------------------------------------------------- Infrastructure groups

/**
 * Resource kind from the file path alone (the scanner's own rule ids are not relied on).
 * Order matters: CI and Compose YAML must be recognised before the generic Kubernetes YAML guess.
 * Other YAML/JSON is called Kubernetes because trivy config only reports files it recognised as
 * an IaC type; this is a heuristic and an unrecognised file lands in 'Other'.
 */
export function infraKindOf(filePath: string | null): InfraResourceKind {
  if (!filePath) return 'Other';
  const p = filePath.replace(/\\/g, '/').toLowerCase();
  const base = p.slice(p.lastIndexOf('/') + 1);
  if (
    p.startsWith('.github/workflows/') ||
    p.includes('/.github/workflows/') ||
    base === '.gitlab-ci.yml' ||
    base === '.gitlab-ci.yaml' ||
    p.startsWith('.circleci/') ||
    p.includes('/.circleci/') ||
    base === 'azure-pipelines.yml' ||
    base === 'bitbucket-pipelines.yml' ||
    base === 'jenkinsfile'
  ) {
    return 'CI';
  }
  if (/^(docker-)?compose([.-].+)?\.ya?ml$/.test(base)) return 'Docker Compose';
  if (base === 'dockerfile' || base.startsWith('dockerfile.') || base.endsWith('.dockerfile') || base === 'containerfile') {
    return 'Dockerfile';
  }
  if (base.endsWith('.tf') || base.endsWith('.tf.json') || base.endsWith('.tfvars')) return 'Terraform';
  if (base.endsWith('.yaml') || base.endsWith('.yml')) return 'Kubernetes';
  return 'Other';
}

export function groupInfra(findings: FindingDto[]): SecurityFindingGroupDto[] {
  const counts = new Map<InfraResourceKind, number>();
  for (const f of findings) {
    const k = infraKindOf(f.filePath);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const order: InfraResourceKind[] = ['Dockerfile', 'Docker Compose', 'Kubernetes', 'Terraform', 'CI', 'Other'];
  return order.filter((k) => counts.has(k)).map((k) => ({ key: k, label: k, count: counts.get(k)! }));
}

export const APPSEC_SPEC: ModuleSpec = {
  moduleId: '01',
  checkId: APPSEC_CHECK_ID,
  checkName: 'Static code rules',
  incompleteReason: 'The code rules check did not complete for this audit',
  group: groupAppsec,
};

export const INFRA_SPEC: ModuleSpec = {
  moduleId: '13',
  checkId: INFRA_CHECK_ID,
  checkName: 'Infrastructure misconfiguration',
  incompleteReason: 'The infrastructure check did not complete for this audit',
  group: groupInfra,
};
