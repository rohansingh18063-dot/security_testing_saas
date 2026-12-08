import { Injectable } from '@nestjs/common';
import { ACCURACY_LIMITATIONS, MODULE_REGISTRY } from '@audit/shared';
import type {
  AccuracyMeasurement,
  AccuracyMetric,
  AccuracyModuleSummary,
  AccuracyRunRow,
  AccuracySplit,
  AccuracySummaryDto,
} from '@audit/shared';
import { DbService } from '../db/db.service';

export type RunDbRow = {
  module_id: string;
  run_at: Date;
  git_sha: string;
  tool_versions: unknown;
  corpus_version: string | null;
  split: string;
  language: string;
  n_positive: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  precision_ci_low: number | null;
  precision_ci_high: number | null;
  recall: number | null;
  recall_ci_low: number | null;
  recall_ci_high: number | null;
};

const metric = (v: number | null, lo: number | null, hi: number | null): AccuracyMetric | null =>
  v === null || lo === null || hi === null ? null : { value: v, lo, hi };

const measurement = (r: RunDbRow): AccuracyMeasurement => ({
  split: r.split as AccuracySplit,
  language: r.language,
  tp: r.tp,
  fp: r.fp,
  fn: r.fn,
  nPositive: r.n_positive,
  precision: metric(r.precision, r.precision_ci_low, r.precision_ci_high),
  recall: metric(r.recall, r.recall_ci_low, r.recall_ci_high),
});

/**
 * Pure: latest stored run per module, as the page shows it. A module with no row is 'not_measured' (never an estimate).
 * Only the 21 registered modules are listed; stored rows for any other id are ignored. Modules are never combined.
 * The "latest run" of a module is the newest run_at that has any row for it; rows of older runs are not mixed in.
 */
export function buildSummary(rows: RunDbRow[], now: Date = new Date()): AccuracySummaryDto {
  const modules: AccuracyModuleSummary[] = MODULE_REGISTRY.map((m) => {
    const mine = rows.filter((r) => r.module_id === m.id);
    if (mine.length === 0) {
      return { moduleId: m.id, name: m.name, status: 'not_measured', runAt: null, gitSha: null, toolVersions: [], corpusVersion: null, total: null, splits: [] };
    }
    const newest = Math.max(...mine.map((r) => r.run_at.getTime()));
    const latest = mine.filter((r) => r.run_at.getTime() === newest);
    const total = latest.find((r) => r.language === 'all' && r.split === 'all');
    const head = total ?? latest[0]!;
    const tools = Array.isArray(head.tool_versions) ? (head.tool_versions as unknown[]).filter((t): t is string => typeof t === 'string') : [];
    return {
      moduleId: m.id,
      name: m.name,
      status: 'measured',
      runAt: head.run_at.toISOString(),
      gitSha: head.git_sha,
      toolVersions: tools,
      corpusVersion: head.corpus_version,
      total: total ? measurement(total) : null,
      splits: latest.filter((r) => r.language === 'all' && r.split !== 'all').map(measurement),
    };
  });
  return { generatedAt: now.toISOString(), modules, limitations: [...ACCURACY_LIMITATIONS] };
}

@Injectable()
export class AccuracyService {
  constructor(private readonly db: DbService) {}

  async summary(): Promise<AccuracySummaryDto> {
    const rows = await this.db.withoutTenant(async (client) => {
      const res = await client.query<RunDbRow>(
        `SELECT r.module_id, r.run_at, r.git_sha, r.tool_versions, r.corpus_version, r.split, r.language, r.n_positive,
                r.tp, r.fp, r.fn, r.precision, r.precision_ci_low, r.precision_ci_high, r.recall, r.recall_ci_low, r.recall_ci_high
           FROM accuracy_runs r
           JOIN (SELECT module_id, max(run_at) AS run_at FROM accuracy_runs GROUP BY module_id) l
             ON l.module_id = r.module_id AND l.run_at = r.run_at
          WHERE r.language = 'all'
          ORDER BY r.module_id, r.split`,
      );
      return res.rows;
    });
    return buildSummary(rows);
  }

  /** Internal write path (staff token): goes through the SECURITY DEFINER function, never a direct INSERT. */
  async record(staffId: string, rows: AccuracyRunRow[]): Promise<{ inserted: number }> {
    const inserted = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{ n: number }>(`SELECT accuracy_record_run($1::text, $2::jsonb) AS n`, [`staff:${staffId}`.slice(0, 64), JSON.stringify(rows)]);
      return res.rows[0]?.n ?? 0;
    });
    return { inserted };
  }
}
