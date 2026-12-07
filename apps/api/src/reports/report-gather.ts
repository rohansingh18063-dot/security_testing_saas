import type { PoolClient } from 'pg';
import { getModuleInfo, isMaskedSnippet, plannedChecksFor, scrubText } from '@audit/shared';

/**
 * Reads everything a report needs for one audit, inside the caller's tenant transaction (RLS applies).
 * Pure data gathering: returns plain objects shaped like the ReportManifest fields. Only the columns
 * listed in the SELECTs are read; evidence is never read for modules other than '06' (where the
 * database constraint guarantees a fixed mask) and is re-checked with isMaskedSnippet.
 */

/** Upper bound of findings in one report; beyond it the report says so (see `findingsTruncated`). */
export const MAX_REPORT_FINDINGS = 10000;

interface AuditRow {
  id: string;
  profile: string;
  status: string;
  plan: unknown;
  created_at: Date;
  finished_at: Date | null;
  project_name: string;
  content_hash_hex: string | null;
}
interface ModuleRow {
  module_id: string;
  status: string;
  reason_code: string | null;
  reason: string | null;
  result_summary: unknown;
}
interface FindingRow {
  id: string;
  module_id: string;
  rule_id: string;
  title: string;
  severity: string;
  confidence: string;
  file_path: string | null;
  line: number | null;
  cwe: string[] | null;
  evidence_masked: string | null;
  created_at: Date;
  package_ecosystem: string | null;
  package_name: string | null;
  installed_version: string | null;
  fixed_version: string | null;
}

// Module states that mean "we did not assess this" (not_applicable is a fact about the project, listed in modules only).
const NOT_ASSESSED_STATUSES = new Set(['not_assessed', 'error', 'skipped', 'cancelled', 'pending', 'running']);

export interface GatheredAudit {
  audit: {
    id: string;
    projectName: string;
    contentHash: string | null;
    profile: string;
    createdAt: string;
    finishedAt: string | null;
    status: string;
  };
  plan: unknown;
  modules: { moduleId: string; name: string; status: string; reasonCode: string | null; reason: string | null }[];
  scannerManifest: { scanner: string; version: string; moduleId: string }[];
  scores: unknown | null;
  coverage: { overall: number; partial: boolean } | null;
  formulaVersion: string | null;
  findings: Record<string, unknown>[];
  modulesNotAssessed: { moduleId: string; name: string; reasonCode: string; reason: string }[];
  checksNotAssessed: { moduleId: string; checkId: string; name: string; reasonCode: string | null; reason: string | null }[];
  findingsTruncated: boolean;
}

function scannerOf(summary: unknown): { scanner: string; version: string } | null {
  if (!summary || typeof summary !== 'object') return null;
  const s = summary as Record<string, unknown>;
  if (typeof s.scanner === 'string' && typeof s.scannerVersion === 'string') {
    return { scanner: s.scanner, version: s.scannerVersion };
  }
  return null;
}

/** Returns null when the audit is not visible to the tenant (RLS) or does not exist. */
export async function gatherAudit(client: PoolClient, auditId: string): Promise<GatheredAudit | null> {
  const a = await client.query<AuditRow>(
    `SELECT a.id, a.profile, a.status, a.plan, a.created_at, a.finished_at, p.name AS project_name,
            encode(s.content_hash, 'hex') AS content_hash_hex
       FROM audits a
       JOIN projects p ON p.id = a.project_id
       LEFT JOIN snapshots s ON s.id = a.snapshot_id
      WHERE a.id = $1::uuid`,
    [auditId],
  );
  const audit = a.rows[0];
  if (!audit) return null;

  const mods = await client.query<ModuleRow>(
    `SELECT module_id, status, reason_code, reason, result_summary
       FROM audit_modules WHERE audit_id = $1::uuid ORDER BY module_id`,
    [auditId],
  );
  // score_summaries is written by the coverage finish hook; absent => scores null (never invented).
  const sc = await client.query<{ formula_version: string; summary: unknown }>(
    `SELECT formula_version, summary FROM score_summaries WHERE audit_id = $1::uuid`,
    [auditId],
  );
  const fr = await client.query<FindingRow>(
    `SELECT id, module_id, rule_id, title, severity, confidence, file_path, line, cwe,
            CASE WHEN module_id = '06' THEN evidence_masked ELSE NULL END AS evidence_masked,
            created_at, package_ecosystem, package_name, installed_version, fixed_version
       FROM audit_findings WHERE audit_id = $1::uuid
      ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
                 WHEN 'low' THEN 3 ELSE 4 END, module_id, file_path NULLS LAST, line NULLS LAST, id
      LIMIT $2::int`,
    [auditId, MAX_REPORT_FINDINGS + 1],
  );

  // Check-level gaps: outcome not_assessed or error. Only code and reason text are read (scrubbed), never evidence.
  const cr = await client.query<{ module_id: string; check_id: string; reason_code: string | null; reason: string | null }>(
    `SELECT module_id, check_id, reason_code, reason
       FROM check_results
      WHERE audit_id = $1::uuid AND outcome IN ('not_assessed', 'error')
      ORDER BY module_id, check_id`,
    [auditId],
  );
  const checksNotAssessed = cr.rows.map((r) => ({
    moduleId: r.module_id,
    checkId: r.check_id,
    name: plannedChecksFor([r.module_id]).find((c) => c.checkId === r.check_id)?.name ?? r.check_id,
    reasonCode: r.reason_code,
    reason: r.reason === null ? null : scrubText(r.reason),
  }));

  const nameOf = (id: string): string => getModuleInfo(id)?.name ?? `Module ${id}`;
  const modules = mods.rows.map((m) => ({
    moduleId: m.module_id,
    name: nameOf(m.module_id),
    status: m.status,
    reasonCode: m.reason_code,
    reason: m.reason,
  }));
  const scannerManifest = mods.rows.flatMap((m) => {
    const s = scannerOf(m.result_summary);
    return s ? [{ ...s, moduleId: m.module_id }] : [];
  });
  const modulesNotAssessed = mods.rows
    .filter((m) => NOT_ASSESSED_STATUSES.has(m.status))
    .map((m) => ({
      moduleId: m.module_id,
      name: nameOf(m.module_id),
      reasonCode: m.reason_code ?? 'not_completed',
      reason: m.reason ?? 'This module did not finish, so nothing was assessed for it.',
    }));

  const truncated = fr.rows.length > MAX_REPORT_FINDINGS;
  const findings = fr.rows.slice(0, MAX_REPORT_FINDINGS).map((f) => ({
    id: f.id,
    auditId,
    moduleId: f.module_id,
    ruleId: f.rule_id,
    title: scrubText(f.title),
    severity: f.severity,
    confidence: f.confidence,
    filePath: f.file_path,
    line: f.line,
    evidenceMasked: f.module_id === '06' && isMaskedSnippet(f.evidence_masked) ? f.evidence_masked : null,
    cwe: f.cwe ?? [],
    detectedAt: f.created_at.toISOString(),
    package: f.package_name
      ? {
          ecosystem: f.package_ecosystem,
          name: f.package_name,
          installedVersion: f.installed_version,
          fixedVersion: f.fixed_version,
        }
      : null,
  }));

  const score = sc.rows[0];
  const summary = (score?.summary ?? null) as { overall?: { coverage?: number; partial?: boolean } } | null;
  const coverage =
    summary?.overall && typeof summary.overall.coverage === 'number'
      ? { overall: summary.overall.coverage, partial: summary.overall.partial === true }
      : null;

  return {
    audit: {
      id: audit.id,
      projectName: audit.project_name,
      contentHash: audit.content_hash_hex,
      profile: audit.profile,
      createdAt: audit.created_at.toISOString(),
      finishedAt: audit.finished_at ? audit.finished_at.toISOString() : null,
      status: audit.status,
    },
    plan: audit.plan,
    modules,
    scannerManifest,
    scores: score ? score.summary : null,
    coverage,
    formulaVersion: score ? score.formula_version : null,
    findings,
    modulesNotAssessed,
    checksNotAssessed,
    findingsTruncated: truncated,
  };
}
