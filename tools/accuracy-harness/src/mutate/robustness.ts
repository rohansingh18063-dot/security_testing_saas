import type { NormalizedFinding } from '@audit/shared';
import { matchFixture, type GroundTruth } from '../match.js';
import { wilson, type Interval } from '../wilson.js';
import type { CaseRecord, VariantKind } from './generate.js';

export interface Detection {
  detected: boolean;
  ruleId?: string;
  /** Not matched within the harness line tolerance, but the scan has a finding in the same file within NEAR_LINES: usually line drift from inserted lines, not a lost detection. */
  nearMiss?: boolean;
}
/** Search radius for near misses (the harness matcher itself uses 3). */
export const NEAR_LINES = 10;
/** kind -> case key -> detection. Only kinds that were actually scanned appear. */
export type DetectionMap = Record<string, Record<string, Detection>>;

export const caseKey = (c: Pick<CaseRecord, 'fixture' | 'id'>): string => `${c.fixture}:${c.id}`;

/** Findings of one scan (paths `<fixture>/<file>`) matched against that variant's derived ground truth. */
export function detectKind(gts: GroundTruth[], findings: NormalizedFinding[]): Record<string, Detection> {
  const out: Record<string, Detection> = {};
  for (const gt of gts) {
    const prefix = `${gt.fixture}/`;
    const mine = findings
      .filter((f) => f.file !== undefined && f.file.replace(/\\/g, '/').startsWith(prefix))
      .map((f) => ({ ...f, file: f.file!.replace(/\\/g, '/').slice(prefix.length) }));
    const m = matchFixture(gt, mine);
    for (const { issue, finding } of m.matched) out[`${gt.fixture}:${issue.id}`] = { detected: true, ruleId: finding.ruleId };
    for (const issue of [...m.missedConfirmed, ...m.missedUnconfirmed]) {
      const near = m.unmatchedFindings.some((f) => f.file !== undefined && f.line !== undefined && f.file.replace(/\\/g, '/') === issue.file && Math.abs(f.line - (issue.line ?? 0)) <= NEAR_LINES);
      out[`${gt.fixture}:${issue.id}`] = near ? { detected: false, nearMiss: true } : { detected: false };
    }
  }
  return out;
}

export interface Tally {
  k: number;
  n: number;
  ci: Interval | null;
}
const tally = (k: number, n: number): Tally => ({ k, n, ci: wilson(k, n) });

export interface KindRow {
  kind: string;
  /** Cases detected on the original (identity) scan. */
  origDetected: number;
  /** ... of which this mutation actually touched (the meaningful denominator). */
  affected: Tally;
  /** Same, but a near miss counts as kept (upper bound: separates line drift from real losses). */
  affectedLenient: Tally;
  /** All originally detected cases, touched or not. */
  all: Tally;
  /** Recall on this kind's mutants over every case (not only originally detected ones). */
  recall: Tally;
  /** Cases missed originally but detected in the mutant. */
  newlyDetected: number;
}
export interface ClassRow {
  category: string;
  total: number;
  recallOrig: Tally;
  /** Affected, originally detected case x kind trials pooled over all mutation kinds (trials are not independent). */
  pooledAffected: Tally;
  byKind: Record<string, Tally>;
}
export interface Lost {
  key: string;
  category: string;
  file: string;
  origLine: number;
  kind: string;
  ruleId: string;
  nearMiss: boolean;
}
export interface Robustness {
  kinds: KindRow[];
  classes: ClassRow[];
  lost: Lost[];
  /** rule id -> kind -> number of lost cases. */
  breaks: Record<string, Record<string, number>>;
  totalCases: number;
  origRecall: Tally;
}

export function computeRobustness(cases: CaseRecord[], det: DetectionMap, mutKinds: VariantKind[]): Robustness {
  const orig = det['identity'] ?? {};
  const origHit = (c: CaseRecord): boolean => orig[caseKey(c)]?.detected === true;
  const kinds: KindRow[] = [];
  const lost: Lost[] = [];
  const breaks: Robustness['breaks'] = {};
  const cats = [...new Set(cases.map((c) => c.category))].sort();
  const classes: ClassRow[] = cats.map((category) => {
    const cs = cases.filter((c) => c.category === category);
    return { category, total: cs.length, recallOrig: tally(cs.filter(origHit).length, cs.length), pooledAffected: tally(0, 0), byKind: {} };
  });
  const pooled = new Map<string, { k: number; n: number }>(cats.map((c) => [c, { k: 0, n: 0 }]));
  const byKind = new Map<string, { k: number; n: number }>();

  for (const kind of mutKinds) {
    if (kind === 'identity' || !det[kind]) continue;
    const d = det[kind]!;
    let aK = 0, aL = 0, aN = 0, allK = 0, allN = 0, recK = 0, newly = 0;
    for (const c of cases) {
      const v = c.variants[kind];
      if (!v) continue;
      const hit = d[caseKey(c)]?.detected === true;
      if (hit) recK++;
      if (!origHit(c)) {
        if (hit) newly++;
        continue;
      }
      allN++;
      if (hit) allK++;
      if (v.affected) {
        aN++;
        if (hit) aK++;
        if (hit || d[caseKey(c)]?.nearMiss) aL++;
        const p = pooled.get(c.category)!;
        p.n++;
        if (hit) p.k++;
        const bk = byKind.get(`${c.category}\u0000${kind}`) ?? { k: 0, n: 0 };
        bk.n++;
        if (hit) bk.k++;
        byKind.set(`${c.category}\u0000${kind}`, bk);
        if (!hit) {
          const ruleId = orig[caseKey(c)]!.ruleId ?? 'unknown';
          const nearMiss = d[caseKey(c)]?.nearMiss === true;
          lost.push({ key: caseKey(c), category: c.category, file: c.file, origLine: c.origLine, kind, ruleId, nearMiss });
          if (!nearMiss) (breaks[ruleId] ??= {})[kind] = (breaks[ruleId]![kind] ?? 0) + 1;
        }
      }
    }
    const total = cases.filter((c) => c.variants[kind]).length;
    kinds.push({ kind, origDetected: cases.filter((c) => c.variants[kind] && origHit(c)).length, affected: tally(aK, aN), affectedLenient: tally(aL, aN), all: tally(allK, allN), recall: tally(recK, total), newlyDetected: newly });
  }
  for (const cl of classes) {
    const p = pooled.get(cl.category)!;
    cl.pooledAffected = tally(p.k, p.n);
    for (const [key, v] of byKind) {
      const [cat, kind] = key.split('\u0000');
      if (cat === cl.category) cl.byKind[kind!] = tally(v.k, v.n);
    }
  }
  return { kinds, classes, lost, breaks, totalCases: cases.length, origRecall: tally(cases.filter(origHit).length, cases.length) };
}
