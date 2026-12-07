import type { Row } from './rows.js';
import { isTotal } from './rows.js';

export interface Floor {
  precision: number | null;
  recall: number | null;
}

export interface FloorsFile {
  schema: 1;
  note?: string;
  /** Applied to the module total (all languages, all splits) of the run. */
  floors: Record<string, Floor>;
  /** Optional: applied to rows with split = holdout, language all. Absent until a holdout exists. */
  holdoutFloors?: Record<string, Floor>;
}

export type FloorStatus = 'pass' | 'fail' | 'not-measured' | 'no-floor';

export interface FloorCheck {
  moduleId: string;
  scope: 'all' | 'holdout';
  metric: 'precision' | 'recall';
  floor: number | null;
  measured: number | null;
  n: number | null;
  status: FloorStatus;
}

export interface FloorResult {
  passed: boolean;
  checks: FloorCheck[];
  /** One line per failed check. */
  failures: string[];
}

const EPS = 1e-9;

/**
 * Compare measured rows with floors. A measured value below its floor fails. A null floor is "no-floor"
 * (nothing enforced). A floor that exists but has no measurement in this run is "not-measured": reported,
 * and failing only when `strictMissing` is set (for CI runs that are expected to measure everything).
 */
export function checkFloors(rows: Row[], file: FloorsFile, opts: { strictMissing?: boolean } = {}): FloorResult {
  const checks: FloorCheck[] = [];
  const run = (scope: 'all' | 'holdout', floors: Record<string, Floor> | undefined): void => {
    for (const [moduleId, floor] of Object.entries(floors ?? {})) {
      const row = rows.find((r) =>
        r.moduleId === moduleId && (scope === 'all' ? isTotal(r) : r.language === 'all' && r.split === 'holdout'),
      );
      for (const metric of ['precision', 'recall'] as const) {
        const f = floor[metric];
        const iv = row ? row[metric] : null;
        let status: FloorStatus;
        if (f === null || f === undefined) status = 'no-floor';
        else if (!iv) status = 'not-measured';
        else status = iv.value + EPS >= f ? 'pass' : 'fail';
        checks.push({ moduleId, scope, metric, floor: f ?? null, measured: iv?.value ?? null, n: iv?.n ?? null, status });
      }
    }
  };
  run('all', file.floors);
  run('holdout', file.holdoutFloors);

  const failures = checks
    .filter((c) => c.status === 'fail' || (opts.strictMissing && c.status === 'not-measured'))
    .map((c) =>
      c.status === 'fail'
        ? `module ${c.moduleId} ${c.scope} ${c.metric} ${c.measured!.toFixed(3)} (N=${c.n}) is below floor ${c.floor}`
        : `module ${c.moduleId} ${c.scope} ${c.metric} has a floor (${c.floor}) but was not measured`,
    );
  return { passed: failures.length === 0, checks, failures };
}

export function parseFloors(json: unknown): FloorsFile {
  const f = json as FloorsFile;
  if (!f || f.schema !== 1 || typeof f.floors !== 'object' || f.floors === null) throw new Error('floors file: expected {schema:1, floors:{...}}');
  for (const [m, fl] of Object.entries({ ...f.floors, ...(f.holdoutFloors ?? {}) })) {
    for (const k of ['precision', 'recall'] as const) {
      const v = (fl as Floor)[k];
      if (v !== null && (typeof v !== 'number' || v < 0 || v > 1)) throw new Error(`floors file: module ${m} ${k} must be null or a number in [0,1]`);
    }
  }
  return f;
}
