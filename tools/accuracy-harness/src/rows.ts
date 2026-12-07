import type { FixtureResult } from './metrics.js';
import { wilson, type Interval } from './wilson.js';

export type Split = 'dev' | 'holdout';

/** Raw counts for one (module, language, split) cell. Additive across fixtures and runs. */
export interface RowCounts {
  moduleId: string;
  language: string;
  split: Split;
  /** True when no split field was present in the ground truth and 'dev' was assumed. */
  splitDefaulted: boolean;
  tp: number;
  fp: number;
  fn: number;
  lookAlikeHits: number;
  unconfirmedMatched: number;
  unconfirmedMissed: number;
}

export interface Row extends RowCounts {
  /** language 'all' / split 'all' = module total. These are per module, never across modules. */
  precision: Interval | null; // k = tp, n = tp + fp
  recall: Interval | null; // k = tp, n = tp + fn
}

const key = (c: Pick<RowCounts, 'moduleId' | 'language' | 'split'>): string => `${c.moduleId}\u0000${c.language}\u0000${c.split}`;

/** Per-issue `language` / `split` override the fixture-level ones; look-alike and FP rows use the fixture's. */
export function countRows(results: FixtureResult[], onlyModule?: string): RowCounts[] {
  const cells = new Map<string, RowCounts>();
  const get = (moduleId: string, language: string, split: Split, defaulted: boolean): RowCounts => {
    const probe = { moduleId, language, split };
    let c = cells.get(key(probe));
    if (!c) {
      c = { ...probe, splitDefaulted: defaulted, tp: 0, fp: 0, fn: 0, lookAlikeHits: 0, unconfirmedMatched: 0, unconfirmedMissed: 0 };
      cells.set(key(probe), c);
    }
    if (!defaulted) c.splitDefaulted = false;
    return c;
  };
  const keep = (m: string): boolean => onlyModule === undefined || m === onlyModule;

  for (const { groundTruth: g, match } of results) {
    const fxSplit = g.split;
    const meta = (i?: { language?: string; split?: Split }): [string, Split, boolean] => {
      const sp = i?.split ?? fxSplit;
      return [i?.language ?? g.language, sp ?? 'dev', sp === undefined];
    };
    for (const { issue } of match.matched) {
      if (!keep(issue.moduleId)) continue;
      const c = get(issue.moduleId, ...meta(issue));
      if (issue.confirmed) c.tp++;
      else c.unconfirmedMatched++;
    }
    for (const i of match.missedConfirmed) if (keep(i.moduleId)) get(i.moduleId, ...meta(i)).fn++;
    for (const i of match.missedUnconfirmed) if (keep(i.moduleId)) get(i.moduleId, ...meta(i)).unconfirmedMissed++;
    for (const f of match.unmatchedFindings) if (keep(f.moduleId)) get(f.moduleId, ...meta()).fp++;
    for (const h of match.lookAlikeHits) if (keep(h.finding.moduleId)) get(h.finding.moduleId, ...meta()).lookAlikeHits++;
  }
  return [...cells.values()];
}

function toRow(c: RowCounts): Row {
  return { ...c, precision: wilson(c.tp, c.tp + c.fp), recall: wilson(c.tp, c.tp + c.fn) };
}

/** Sum counts from several runs/fixtures that share cells. */
export function mergeCounts(all: RowCounts[]): RowCounts[] {
  const cells = new Map<string, RowCounts>();
  for (const c of all) {
    const k = key(c);
    const t = cells.get(k);
    if (!t) cells.set(k, { ...c });
    else {
      t.tp += c.tp; t.fp += c.fp; t.fn += c.fn; t.lookAlikeHits += c.lookAlikeHits;
      t.unconfirmedMatched += c.unconfirmedMatched; t.unconfirmedMissed += c.unconfirmedMissed;
      t.splitDefaulted = t.splitDefaulted && c.splitDefaulted;
    }
  }
  return [...cells.values()];
}

const sumInto = (t: RowCounts, c: RowCounts): void => {
  t.tp += c.tp; t.fp += c.fp; t.fn += c.fn; t.lookAlikeHits += c.lookAlikeHits;
  t.unconfirmedMatched += c.unconfirmedMatched; t.unconfirmedMissed += c.unconfirmedMissed;
};

/**
 * Rows per module x language x split, plus per module x split (language 'all') and a module total
 * (language 'all', split 'all'). Rows are never summed across modules.
 */
export function buildRows(counts: RowCounts[]): Row[] {
  const merged = mergeCounts(counts);
  const out: RowCounts[] = [...merged];
  const rollup = (pick: (c: RowCounts) => { language: string; split: Split | 'all' }): void => {
    const cells = new Map<string, RowCounts>();
    for (const c of merged) {
      const { language, split } = pick(c);
      const k = `${c.moduleId}\u0000${language}\u0000${split}`;
      let t = cells.get(k);
      if (!t) {
        t = { moduleId: c.moduleId, language, split: split as Split, splitDefaulted: c.splitDefaulted, tp: 0, fp: 0, fn: 0, lookAlikeHits: 0, unconfirmedMatched: 0, unconfirmedMissed: 0 };
        cells.set(k, t);
      }
      sumInto(t, c);
      t.splitDefaulted = t.splitDefaulted && c.splitDefaulted;
    }
    out.push(...cells.values());
  };
  rollup((c) => ({ language: 'all', split: c.split })); // per module x split
  rollup(() => ({ language: 'all', split: 'all' })); // module total
  return out
    .map(toRow)
    .sort((a, b) => a.moduleId.localeCompare(b.moduleId) || order(a) - order(b) || a.language.localeCompare(b.language) || a.split.localeCompare(b.split));
}

/** Detail rows first, then per-split rollups, then the module total. */
const order = (r: Row): number => (r.split === ('all' as Split) ? 2 : r.language === 'all' ? 1 : 0);

export const isTotal = (r: Row): boolean => r.language === 'all' && (r.split as string) === 'all';
