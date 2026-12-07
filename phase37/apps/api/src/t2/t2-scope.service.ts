import { Injectable, NotFoundException } from '@nestjs/common';
import {
  T2_MODULE_IDS,
  TERMINAL_AUDIT_STATUSES,
  type T2AiHintDto,
  type T2ModuleScopeProjectDto,
  type T2ModuleScopeResponse,
  type T2TestInventoryDto,
} from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import type { AuditModuleRowLite } from '../overview/check-results.service';
import { deriveT2Checks, parseT2Summary, scopeSentence, type T2AssessedSummary } from './t2-checks.mapper';
import { loadT2RuleCounts } from './t2-facts';

interface ProjectRow {
  project_id: string;
  project_name: string;
  audit_id: string | null;
  audit_finished_at: Date | null;
  module_status: string | null;
  reason_code: string | null;
  reason: string | null;
  result_summary: unknown;
}

const NO_AUDIT_REASON = 'No finished audit includes this module yet.';

/**
 * GET /v1/security/t2/:moduleId. Per project: the latest terminal audit that has a row for the module, the
 * scope-aware derived checks, the languages assessed and NOT assessed, any AI explanations, and (module 12) the
 * static test inventory. Read-only; tenant data only through DbService.withTenant (RLS); bound parameters only.
 * result_summary is worker-written JSON: every field is re-validated here and only whitelisted fields are returned,
 * so nothing the worker (or text from a customer's repository) put in it can reach the response unfiltered.
 */
@Injectable()
export class T2ScopeService {
  constructor(private readonly db: DbService) {}

  async forModule(moduleId: string, user: AuthUser, projectId?: string): Promise<T2ModuleScopeResponse> {
    if (!(T2_MODULE_IDS as readonly string[]).includes(moduleId)) throw new NotFoundException('Unknown module');

    const data = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const p = await client.query<ProjectRow>(
        `SELECT p.id AS project_id, p.name AS project_name,
                la.audit_id, la.finished_at AS audit_finished_at,
                la.module_status, la.reason_code, la.reason, la.result_summary
           FROM projects p
           LEFT JOIN LATERAL (
             SELECT a.id AS audit_id, a.finished_at,
                    m.status AS module_status, m.reason_code, m.reason, m.result_summary
               FROM audits a
               JOIN audit_modules m ON m.audit_id = a.id AND m.module_id = $2
              WHERE a.project_id = p.id AND a.status = ANY($3::text[])
              ORDER BY a.finished_at DESC NULLS LAST, a.created_at DESC
              LIMIT 1
           ) la ON true
          WHERE p.archived_at IS NULL AND ($1::uuid IS NULL OR p.id = $1::uuid)
          ORDER BY lower(p.name), p.id`,
        [projectId ?? null, moduleId, [...TERMINAL_AUDIT_STATUSES]],
      );
      const counts = new Map<string, Record<string, number>>();
      for (const r of p.rows) {
        if (r.audit_id !== null) counts.set(r.audit_id, await loadT2RuleCounts(client, r.audit_id, moduleId));
      }
      return { rows: p.rows, counts };
    });

    // A specific project that RLS hides (other org) or that does not exist looks the same.
    if (projectId !== undefined && data.rows.length === 0) throw new NotFoundException('Project not found');

    return { moduleId, projects: data.rows.map((r) => toProjectDto(moduleId, r, r.audit_id ? data.counts.get(r.audit_id) ?? {} : {})) };
  }
}

export function toProjectDto(moduleId: string, r: ProjectRow, ruleCounts: Record<string, number>): T2ModuleScopeProjectDto {
  const base = { projectId: r.project_id, projectName: r.project_name };
  if (r.audit_id === null || r.module_status === null) {
    return {
      ...base,
      auditId: null,
      auditFinishedAt: null,
      // Same honest shape as every other module without an audit: not assessed, never passed.
      checks: deriveT2Checks({ module_id: moduleId, status: 'pending', reason_code: 'no_audit_yet', reason: NO_AUDIT_REASON }, {}),
      languagesAssessed: [],
      unassessedLanguages: [],
      hypothesisCount: 0,
      scopeStatement: NO_AUDIT_REASON,
      aiHints: [],
      aiStatus: 'unknown',
      testInventory: null,
    };
  }
  const mod: AuditModuleRowLite = {
    module_id: moduleId,
    status: r.module_status,
    reason_code: r.reason_code,
    reason: r.reason,
    result_summary: r.result_summary,
  };
  const summary = r.module_status === 'completed' ? parseT2Summary(r.result_summary) : null;
  return {
    ...base,
    auditId: r.audit_id,
    auditFinishedAt: r.audit_finished_at ? r.audit_finished_at.toISOString() : null,
    checks: deriveT2Checks(mod, ruleCounts),
    languagesAssessed: summary?.languagesAssessed ?? [],
    unassessedLanguages: summary?.unassessedLanguages ?? [],
    hypothesisCount: summary?.hypothesisCount ?? 0,
    scopeStatement: summary ? scopeSentence(summary) : r.reason ?? 'This module did not record which code it looked at.',
    aiHints: summary ? aiHintsOf(summary) : [],
    aiStatus: summary ? aiStatusOf(summary) : 'unknown',
    testInventory: moduleId === '12' && summary ? inventoryOf(summary) : null,
  };
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);

function aiStatusOf(s: T2AssessedSummary): T2ModuleScopeProjectDto['aiStatus'] {
  const st = s.aiAssist?.status;
  return st === 'ok' || st === 'failed' || st === 'disabled' ? st : 'unknown';
}

/** Re-validated whitelist copy: the label is fixed here too, whatever is stored. */
function aiHintsOf(s: T2AssessedSummary): T2AiHintDto[] {
  const raw = s.aiAssist?.hints;
  if (!Array.isArray(raw) || aiStatusOf(s) !== 'ok') return [];
  const out: T2AiHintDto[] = [];
  for (const h of raw.slice(0, 50)) {
    const o = h as Record<string, unknown> | null;
    const summary = str(o?.summary, 500);
    const file = str(o?.file, 1000);
    const ruleId = str(o?.ruleId, 200);
    if (!o || summary === '' || file === '' || ruleId === '') continue;
    const conf = o.confidence;
    out.push({
      label: 'AI-generated',
      kind: 'explanation',
      ruleId,
      file,
      startLine: int(o.startLine),
      endLine: int(o.endLine),
      summary,
      confidence: conf === 'high' || conf === 'medium' ? conf : 'low',
    });
  }
  return out;
}

function inventoryOf(s: T2AssessedSummary): T2TestInventoryDto | null {
  const inv = s.inventory;
  if (!inv) return null;
  const cov = s.coverage;
  const status = cov?.status;
  const coverage: T2TestInventoryDto['coverage'] =
    status === 'imported' && typeof cov?.linePct === 'number'
      ? {
          status: 'imported',
          format: str(cov.format, 40),
          file: str(cov.file, 300),
          linePct: cov.linePct,
          branchPct: typeof cov.branchPct === 'number' ? cov.branchPct : null,
          verified: false, // fixed here: a committed report is never verified by this audit
          source: 'committed_report',
        }
      : status === 'unparseable'
        ? { status: 'unparseable', format: str(cov?.format, 40), file: str(cov?.file, 300), reason: str(cov?.reason, 60) }
        : { status: 'none_found' };
  const worst = Array.isArray(inv.worstFiles) ? inv.worstFiles.slice(0, 20) : [];
  return {
    approximate: true,
    truncated: inv.truncated === true,
    testFiles: int(inv.testFiles),
    testFilesAnalysed: int(inv.testFilesAnalysed),
    sourceFiles: int(inv.sourceFiles),
    testCases: int(inv.testCases),
    suites: int(inv.suites),
    skipped: int(inv.skipped),
    focused: int(inv.focused),
    todo: int(inv.todo),
    expectedFailures: int(inv.expectedFailures),
    worstFiles: worst
      .map((w) => w as Record<string, unknown>)
      .filter((w) => typeof w.path === 'string')
      .map((w) => ({ path: str(w.path, 1000), skipped: int(w.skipped), focused: int(w.focused) })),
    testsExecuted: false,
    coverage,
  };
}
