import {
  GIT_HISTORY_RULE_PREFIX,
  deriveGitHistoryCheck,
  MASK_FIXED,
  isMaskedSnippet,
  scrubText,
  type CheckOutcome,
  type FindingDto,
  type SecretsCheckDto,
  type SecretsProjectDto,
} from '@audit/shared';

export const SECRETS_MODULE_ID = '06';

/** Exact wording required by the honesty principle: the ZIP pipeline never includes .git/. */
export const NO_GIT_HISTORY_REASON =
  'ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it';
export const NO_GIT_HISTORY_CODE = 'no_git_history_in_upload';
export const NO_AUDIT_CODE = 'no_audit_yet';
export const NO_AUDIT_REASON = 'No audit has been run for this project yet';

/**
 * The only columns ever read from audit_findings: exactly the FindingDto fields.
 * No description, no end_line, no scanner data.
 */
export const FINDING_COLUMNS = `f.id, f.audit_id, f.module_id, f.rule_id, f.title, f.severity, f.confidence,
  f.file_path, f.line, f.evidence_masked, f.cwe, f.created_at`;

/** SQL twin of SEVERITY_RANK below (most severe first, then path, then line). */
export const FINDING_ORDER = `CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
    WHEN 'low' THEN 3 ELSE 4 END, f.file_path NULLS LAST, f.line NULLS LAST, f.id`;

export interface FindingRow {
  id: string;
  audit_id: string;
  module_id: string;
  rule_id: string;
  title: string;
  severity: string;
  confidence: string;
  file_path: string | null;
  line: number | null;
  evidence_masked: string | null;
  cwe: string[] | null;
  created_at: Date;
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;

export interface MappedFindings {
  findings: FindingDto[];
  /** How many rows had to be rewritten. The caller logs only this number. */
  violations: number;
}

/**
 * Fourth masking layer (Doc principle 1d). For module 06 the evidence must be the fixed mask
 * (with an optional public rule prefix); anything else is replaced, never forwarded.
 * Other modules' evidence is passed through the generic scrubber instead.
 */
export function toFindingDtos(rows: FindingRow[]): MappedFindings {
  let violations = 0;
  const findings = rows.map((r): FindingDto => {
    const isSecret = r.module_id === SECRETS_MODULE_ID;
    let evidence = r.evidence_masked;
    let title = r.title;
    if (isSecret) {
      if (evidence !== null && !isMaskedSnippet(evidence)) {
        evidence = MASK_FIXED;
        violations++;
      }
      const scrubbed = scrubText(title);
      if (scrubbed !== title) {
        title = scrubbed;
        violations++;
      }
    } else if (evidence !== null) {
      const scrubbed = scrubText(evidence);
      if (scrubbed !== evidence) {
        evidence = scrubbed;
        violations++;
      }
    }
    return {
      id: r.id,
      auditId: r.audit_id,
      moduleId: r.module_id,
      ruleId: r.rule_id,
      title,
      severity: r.severity as FindingDto['severity'],
      confidence: r.confidence as FindingDto['confidence'],
      filePath: r.file_path,
      line: r.line,
      evidenceMasked: evidence,
      cwe: r.cwe ?? [],
      detectedAt: r.created_at.toISOString(),
    };
  });
  return { findings: sortFindings(findings), violations };
}

/** Severity rank, then file path (nulls last), then line (nulls last). Stable, returns a copy. */
export function sortFindings(list: FindingDto[]): FindingDto[] {
  return [...list].sort((a, b) => {
    const s = (SEVERITY_RANK[a.severity] ?? 99) - (SEVERITY_RANK[b.severity] ?? 99);
    if (s !== 0) return s;
    if (a.filePath !== b.filePath) {
      if (a.filePath === null) return 1;
      if (b.filePath === null) return -1;
      return a.filePath < b.filePath ? -1 : 1;
    }
    if (a.line !== b.line) {
      if (a.line === null) return 1;
      if (b.line === null) return -1;
      return a.line - b.line;
    }
    return 0;
  });
}

export function summarize(findings: FindingDto[]): SecretsProjectDto['summary'] {
  const bySeverity: Record<string, number> = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  return { total: findings.length, bySeverity };
}

export interface SeverityCountRow {
  audit_id: string;
  severity: string;
  n: number | string;
}

/** Per-audit severity counts (the truth for totals and passed/failed; the item list is capped). */
export const SEVERITY_COUNTS_SQL = `SELECT f.audit_id, f.severity, count(*)::int AS n
    FROM audit_findings f
   WHERE f.module_id = $1 AND f.audit_id = ANY($2::uuid[])
   GROUP BY f.audit_id, f.severity`;

/** Per-audit number of HISTORY findings of a module ($1 module id, $2 audit ids, $3 GIT_HISTORY_LIKE). */
export const GIT_HISTORY_COUNTS_SQL = `SELECT f.audit_id, count(*)::int AS n
    FROM audit_findings f
   WHERE f.module_id = $1 AND f.audit_id = ANY($2::uuid[]) AND f.rule_id LIKE $3
   GROUP BY f.audit_id`;

const PLAIN_COLUMNS = `id, audit_id, module_id, rule_id, title, severity, confidence, file_path, line,
  evidence_masked, cwe, created_at`;

/**
 * Findings list capped PER AUDIT (not across all projects): row_number() partitioned by audit, most severe
 * first. $1 module id, $2 audit ids.
 */
export function cappedFindingsSql(cap: number): string {
  return `SELECT ${PLAIN_COLUMNS}
    FROM (SELECT ${FINDING_COLUMNS},
                 row_number() OVER (PARTITION BY f.audit_id ORDER BY ${FINDING_ORDER}) AS rn
            FROM audit_findings f
           WHERE f.module_id = $1 AND f.audit_id = ANY($2::uuid[])) capped
   WHERE rn <= ${Math.trunc(cap)}`;
}

/** Summary (total, bySeverity) per audit from the count rows. Audits with no rows are absent (use summarize([])). */
export function summariesFromCounts(rows: SeverityCountRow[]): Map<string, SecretsProjectDto['summary']> {
  const out = new Map<string, SecretsProjectDto['summary']>();
  for (const r of rows) {
    const cur = out.get(r.audit_id) ?? summarize([]);
    const n = Number(r.n);
    cur.bySeverity[r.severity] = (cur.bySeverity[r.severity] ?? 0) + n;
    cur.total += n;
    out.set(r.audit_id, cur);
  }
  return out;
}

export interface ModuleStateRow {
  module_status: string;
  reason_code: string | null;
  reason: string | null;
}

/**
 * 'Secrets in files' outcome from the module row. Never "passed" unless the module completed;
 * a module that did not complete is never reported as clean.
 */
export function deriveFilesCheck(mod: ModuleStateRow, findingCount: number): SecretsCheckDto {
  const base = { checkId: 'secrets_in_files' as const, name: 'Secrets in files' };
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
    reason: mod.reason ?? 'The secrets check did not complete for this audit',
  };
}

/** Everything the 'Secrets in git history' check needs beyond the module row. */
export interface GitHistoryFacts {
  /** audit_modules.result_summary of module 06 (what the worker's history scan reported). */
  summary: unknown;
  /** audit_findings of module 06 whose rule_id starts with GIT_HISTORY_RULE_PREFIX. */
  historyFindingCount: number;
  /** projects.source_type. */
  sourceType: string | null;
  /** snapshots.history_object_key IS NOT NULL for the audited snapshot. */
  hasHistoryBundle: boolean;
}

/**
 * Rule-id prefix for history findings, as a bound LIKE parameter (the prefix has no LIKE wildcards).
 * File findings are everything else: the 'Secrets in files' check must not turn red because of history findings.
 */
export const GIT_HISTORY_LIKE = `${GIT_HISTORY_RULE_PREFIX}%`;

/**
 * 'Secrets in git history' outcome.
 * - Without facts (legacy callers, no audit data): not_assessed, 'no_git_history_in_upload' (D-2026-15 wording).
 * - passed / failed ONLY when the audited snapshot has a history bundle AND the worker reported a finished history
 *   scan (deriveGitHistoryCheck also requires gitHistoryAssessed). A summary that claims 'assessed' with no bundle on
 *   the snapshot is ignored: the check stays not_assessed.
 * - A failed history scan is 'error'; it never leaks into the file check.
 */
export function gitHistoryCheck(moduleState?: ModuleStateRow, facts?: GitHistoryFacts): SecretsCheckDto {
  if (moduleState && facts) {
    const verdict = deriveGitHistoryCheck({
      moduleStatus: moduleState.module_status,
      moduleReasonCode: moduleState.reason_code,
      moduleReason: moduleState.reason,
      summary: facts.hasHistoryBundle ? facts.summary : null,
      historyFindingCount: facts.historyFindingCount,
      sourceType: facts.sourceType,
    });
    return { checkId: 'secrets_in_git_history', name: 'Secrets in git history', ...verdict };
  }
  return {
    checkId: 'secrets_in_git_history',
    name: 'Secrets in git history',
    outcome: 'not_assessed',
    reasonCode: NO_GIT_HISTORY_CODE,
    reason: NO_GIT_HISTORY_REASON,
  };
}

export function noAuditChecks(): SecretsCheckDto[] {
  return [
    {
      checkId: 'secrets_in_files',
      name: 'Secrets in files',
      outcome: 'not_assessed',
      reasonCode: NO_AUDIT_CODE,
      reason: NO_AUDIT_REASON,
    },
    {
      checkId: 'secrets_in_git_history',
      name: 'Secrets in git history',
      outcome: 'not_assessed',
      reasonCode: NO_AUDIT_CODE,
      reason: NO_AUDIT_REASON,
    },
  ];
}
