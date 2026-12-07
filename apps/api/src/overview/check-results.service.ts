import { Injectable } from '@nestjs/common';
import {
  MODULE_CHECKS,
  T2_MODULE_IDS,
  dbFreshness,
  type CheckOutcome,
  type DbFreshnessDto,
} from '@audit/shared';
import type { PoolClient } from 'pg';
import type { AuditFinishContext } from '../audits/finish-hooks/audit-finish-hook';
import { loadT2RuleCounts } from '../t2/t2-facts';
import { deriveT2Checks } from '../t2/t2-checks.mapper';
import { DEPS_MODULE_ID, dbDto, deriveDepsChecks, licensesFromGroups, parseEcosystems, type DepGroupRow } from '../security/deps.mapper';
import {
  deriveFilesCheck,
  gitHistoryCheck,
  GIT_HISTORY_LIKE,
  SECRETS_MODULE_ID,
  type GitHistoryFacts,
  type ModuleStateRow,
} from '../security/security.mapper';

export interface AuditModuleRowLite {
  module_id: string;
  status: string;
  reason_code: string | null;
  reason: string | null;
  /** audit_modules.result_summary; only module 06 reads it (git history scan report). */
  result_summary?: unknown;
}

export interface DerivedCheck {
  moduleId: string;
  checkId: string;
  name: string;
  outcome: CheckOutcome;
  reasonCode: string | null;
  reason: string | null;
  mandatory: boolean;
}

/** Facts about one module that the derivation needs beyond the module row itself. */
export interface ModuleFacts {
  /** Rows in audit_findings for this audit and module. */
  findingCount: number;
  /**
   * Only read for module 06: history findings (rule ids 'hist-*') are INCLUDED in findingCount; the files check
   * subtracts them. Absent = unknown = the history check stays not_assessed (never passed by default).
   */
  history?: { historyFindingCount: number; sourceType: string | null; hasHistoryBundle: boolean };
  /** Only read for the T2 modules (02, 11, 19, 20, 12): findings per rule id, used by deriveT2Checks. */
  t2RuleCounts?: Record<string, number>;
  /** Only read for module 05. */
  deps?: {
    scan: { db_updated_at: Date | null; db_downloaded_at: Date | null; ecosystems: unknown } | null;
    packageCount: number;
    groups: DepGroupRow[];
    nowIso: string;
  };
}

type Verdict = Pick<DerivedCheck, 'outcome' | 'reasonCode' | 'reason'>;

/** Used when a module row has no reason_code of its own but the check was still not assessed. */
export const MODULE_NOT_COMPLETED_CODE = 'module_not_completed';
const MAX_REASON_LEN = 500;

/** One generic check per module that has no entry in MODULE_CHECKS. */
export function genericCheckFor(moduleId: string): { moduleId: string; checkId: string; name: string; mandatory: boolean } {
  return { moduleId, checkId: `${moduleId}_module`, name: `Module ${moduleId}`, mandatory: true };
}

/**
 * Verdict that applies to every check of a module that did not produce a result.
 * Returns null when the module completed (checks are then derived from facts).
 * A module that did not run NEVER yields passed: it yields not_assessed with the module's reason.
 */
export function moduleWideVerdict(m: AuditModuleRowLite): Verdict | null {
  switch (m.status) {
    case 'completed':
      return null;
    case 'error':
      return { outcome: 'error', reasonCode: m.reason_code ?? 'scanner_error', reason: m.reason ?? 'The scanner failed to run' };
    case 'not_applicable':
      return { outcome: 'not_applicable', reasonCode: m.reason_code, reason: m.reason };
    case 'cancelled':
      return {
        outcome: 'not_assessed',
        reasonCode: m.reason_code ?? MODULE_NOT_COMPLETED_CODE,
        reason: m.reason ?? 'The audit was cancelled before this module finished',
      };
    case 'skipped':
      return {
        outcome: 'not_assessed',
        reasonCode: m.reason_code ?? MODULE_NOT_COMPLETED_CODE,
        reason: m.reason ?? 'This module was skipped for this audit',
      };
    case 'pending':
    case 'running':
      return {
        outcome: 'not_assessed',
        reasonCode: m.reason_code ?? MODULE_NOT_COMPLETED_CODE,
        reason: m.reason ?? 'This module did not finish before the audit ended',
      };
    default:
      // not_assessed and anything unknown: keep what the module recorded.
      return {
        outcome: 'not_assessed',
        reasonCode: m.reason_code ?? MODULE_NOT_COMPLETED_CODE,
        reason: m.reason ?? 'This module was not assessed',
      };
  }
}

function clip(s: string | null): string | null {
  return s === null ? null : s.slice(0, MAX_REASON_LEN);
}

/**
 * Pure derivation of check outcomes for one module (contract 4). Honesty rules:
 * - module not completed => every planned check carries the module's own state and reason;
 * - completed with findings => failed, completed without => passed;
 * - secrets_in_git_history is passed/failed ONLY when the audited snapshot has a git history bundle and the history
 *   scan finished; otherwise not_assessed 'no_git_history_in_upload' (ZIP uploads), or error when the scan broke;
 * - module 05 reuses the same derivation as GET /v1/security/dependencies so both pages agree.
 * Checks planned in MODULE_CHECKS that no specific rule produced fall back to the generic rule.
 */
export function deriveModuleChecks(mod: AuditModuleRowLite, facts: ModuleFacts): DerivedCheck[] {
  // Phase 3d: T2 modules state their scope. A clean run over only part of the code is not_assessed, never passed.
  if ((T2_MODULE_IDS as readonly string[]).includes(mod.module_id)) return deriveT2Checks(mod, facts.t2RuleCounts ?? {});
  const planned = MODULE_CHECKS[mod.module_id] ?? [genericCheckFor(mod.module_id)];
  const wide = moduleWideVerdict(mod);
  const state: ModuleStateRow = { module_status: mod.status, reason_code: mod.reason_code, reason: mod.reason };

  const specific = new Map<string, Verdict>();
  if (mod.module_id === SECRETS_MODULE_ID) {
    const historyCount = facts.history?.historyFindingCount ?? 0;
    const f = deriveFilesCheck(state, Math.max(0, facts.findingCount - historyCount));
    specific.set(f.checkId, f);
    const historyFacts: GitHistoryFacts | undefined = facts.history
      ? {
          summary: mod.result_summary ?? null,
          historyFindingCount: facts.history.historyFindingCount,
          sourceType: facts.history.sourceType,
          hasHistoryBundle: facts.history.hasHistoryBundle,
        }
      : undefined;
    const g = gitHistoryCheck(state, historyFacts);
    specific.set(g.checkId, g);
  } else if (mod.module_id === DEPS_MODULE_ID && facts.deps) {
    const d = facts.deps;
    const ecosystems = parseEcosystems(d.scan?.ecosystems);
    const fresh = d.scan
      ? dbFreshness(d.scan.db_updated_at ? d.scan.db_updated_at.toISOString() : null, d.nowIso)
      : null;
    const db: DbFreshnessDto | null = d.scan && fresh ? dbDto(d.scan, fresh) : null;
    const checks = deriveDepsChecks({
      module: state,
      ecosystems,
      packageCount: d.packageCount,
      vulnCount: facts.findingCount,
      db,
      licenses: licensesFromGroups(d.groups),
    });
    for (const c of checks) specific.set(c.checkId, c);
  }

  return planned.map((p): DerivedCheck => {
    const v: Verdict =
      specific.get(p.checkId) ??
      wide ?? {
        outcome: facts.findingCount > 0 ? 'failed' : 'passed',
        reasonCode: null,
        reason: null,
      };
    return {
      moduleId: mod.module_id,
      checkId: p.checkId,
      name: p.name,
      mandatory: p.mandatory,
      outcome: v.outcome,
      reasonCode: v.reasonCode ?? null,
      reason: clip(v.reason ?? null),
    };
  });
}

@Injectable()
export class CheckResultsService {
  /**
   * Derives and stores check_results for every module row of the audit (the frozen plan has one
   * audit_modules row per planned or skipped module). Runs on ctx.client, inside the finish
   * transaction. Idempotent: the unique key (audit_id, module_id, check_id) plus DO NOTHING.
   * Returns the number of derived checks. Never logs reasons or finding data.
   */
  async deriveAndStore(ctx: AuditFinishContext): Promise<number> {
    const client = ctx.client;
    const modules = await client.query<AuditModuleRowLite>(
      `SELECT module_id, status, reason_code, reason, result_summary FROM audit_modules
        WHERE audit_id = $1 ORDER BY module_id`,
      [ctx.auditId],
    );
    if (modules.rows.length === 0) return 0;

    const counts = await client.query<{ module_id: string; n: number | string }>(
      `SELECT module_id, count(*)::int AS n FROM audit_findings WHERE audit_id = $1 GROUP BY module_id`,
      [ctx.auditId],
    );
    const countBy = new Map(counts.rows.map((r) => [r.module_id, Number(r.n)]));

    const nowIso = new Date().toISOString();
    const derived: DerivedCheck[] = [];
    for (const m of modules.rows) {
      const facts: ModuleFacts = { findingCount: countBy.get(m.module_id) ?? 0 };
      if (m.module_id === SECRETS_MODULE_ID) facts.history = await this.historyFacts(client, ctx.auditId);
      if (m.module_id === DEPS_MODULE_ID) facts.deps = await this.depsFacts(client, ctx.auditId, nowIso);
      if ((T2_MODULE_IDS as readonly string[]).includes(m.module_id)) {
        facts.t2RuleCounts = await loadT2RuleCounts(client, ctx.auditId, m.module_id);
      }
      derived.push(...deriveModuleChecks(m, facts));
    }
    if (derived.length === 0) return 0;

    await client.query(
      `INSERT INTO check_results (org_id, audit_id, module_id, check_id, outcome, reason_code, reason, mandatory)
       SELECT $1::uuid, $2::uuid, t.module_id, t.check_id, t.outcome, t.reason_code, t.reason, t.mandatory
         FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::boolean[])
              AS t(module_id, check_id, outcome, reason_code, reason, mandatory)
       ON CONFLICT (audit_id, module_id, check_id) DO NOTHING`,
      [
        ctx.orgId,
        ctx.auditId,
        derived.map((d) => d.moduleId),
        derived.map((d) => d.checkId),
        derived.map((d) => d.outcome),
        derived.map((d) => d.reasonCode),
        derived.map((d) => d.reason),
        derived.map((d) => d.mandatory),
      ],
    );
    return derived.length;
  }

  /**
   * Facts for the 'Secrets in git history' check: number of history findings, the project's source type and whether
   * the audited snapshot stored a history bundle. Bound parameters only. No row (or no result) = no bundle.
   */
  private async historyFacts(client: PoolClient, auditId: string): Promise<NonNullable<ModuleFacts['history']>> {
    const r = await client.query<{ n_history: number | string; source_type: string | null; has_history_bundle: boolean | null }>(
      `SELECT (SELECT count(*) FROM audit_findings f
                WHERE f.audit_id = a.id AND f.module_id = $2 AND f.rule_id LIKE $3)::int AS n_history,
              p.source_type,
              (s.history_object_key IS NOT NULL) AS has_history_bundle
         FROM audits a
         JOIN snapshots s ON s.id = a.snapshot_id
         JOIN projects p ON p.id = a.project_id
        WHERE a.id = $1`,
      [auditId, SECRETS_MODULE_ID, GIT_HISTORY_LIKE],
    );
    const row = r.rows[0];
    return {
      historyFindingCount: row ? Number(row.n_history) : 0,
      sourceType: row?.source_type ?? null,
      hasHistoryBundle: row?.has_history_bundle === true,
    };
  }

  private async depsFacts(client: PoolClient, auditId: string, nowIso: string): Promise<NonNullable<ModuleFacts['deps']>> {
    const scan = await client.query<{ db_updated_at: Date | null; db_downloaded_at: Date | null; ecosystems: unknown }>(
      `SELECT db_updated_at, db_downloaded_at, ecosystems FROM audit_dependency_scans WHERE audit_id = $1`,
      [auditId],
    );
    const groups = await client.query<DepGroupRow>(
      `SELECT audit_id, ecosystem, relationship, licenses, count(*)::int AS n
         FROM audit_dependencies WHERE audit_id = $1
        GROUP BY audit_id, ecosystem, relationship, licenses`,
      [auditId],
    );
    const packageCount = groups.rows.reduce((s, g) => s + Number(g.n), 0);
    return { scan: scan.rows[0] ?? null, packageCount, groups: groups.rows, nowIso };
  }
}
