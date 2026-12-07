import { SANDBOX_LIMITS } from '@audit/shared';
import type { CoverageSummary } from '@audit/shared';

/**
 * lcov.info (Istanbul/nyc/c8/jest and coverage.py `lcov` output) -> totals. Pure text scan, no paths kept
 * (file names can leak project structure and are not needed for the check). Customer-attested like JUnit.
 */
export type LcovParse = { ok: true; summary: CoverageSummary } | { ok: false; reason: 'empty' | 'too_large' | 'no_records' | 'inconsistent' };

export function parseLcov(text: string): LcovParse {
  if (text.trim() === '') return { ok: false, reason: 'empty' };
  if (text.length > SANDBOX_LIMITS.reportFileBytes) return { ok: false, reason: 'too_large' };

  const t = { lf: 0, lh: 0, brf: 0, brh: 0, fnf: 0, fnh: 0 };
  let files = 0;
  // Per-record fallbacks when LF/LH are absent (some producers only write DA lines).
  let rec = { lf: undefined as number | undefined, lh: undefined as number | undefined, da: 0, daHit: 0, open: false };

  const close = (): void => {
    if (!rec.open) return;
    files += 1;
    t.lf += rec.lf ?? rec.da;
    t.lh += rec.lh ?? rec.daHit;
    rec = { lf: undefined, lh: undefined, da: 0, daHit: 0, open: false };
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      close();
      rec.open = true;
    } else if (line.startsWith('DA:')) {
      const parts = line.slice(3).split(',');
      const hits = Number(parts[1]);
      if (Number.isFinite(hits)) {
        rec.da += 1;
        if (hits > 0) rec.daHit += 1;
      }
    } else if (line.startsWith('LF:')) rec.lf = int(line.slice(3));
    else if (line.startsWith('LH:')) rec.lh = int(line.slice(3));
    else if (line.startsWith('BRF:')) t.brf += int(line.slice(4));
    else if (line.startsWith('BRH:')) t.brh += int(line.slice(4));
    else if (line.startsWith('FNF:')) t.fnf += int(line.slice(4));
    else if (line.startsWith('FNH:')) t.fnh += int(line.slice(4));
    else if (line === 'end_of_record') close();
  }
  close();

  if (files === 0) return { ok: false, reason: 'no_records' };
  // A report that claims more hits than lines is forged or broken: refuse rather than report a >100% number.
  if (t.lh > t.lf || t.brh > t.brf || t.fnh > t.fnf) return { ok: false, reason: 'inconsistent' };
  return {
    ok: true,
    summary: { format: 'lcov', linesFound: t.lf, linesHit: t.lh, branchesFound: t.brf, branchesHit: t.brh, functionsFound: t.fnf, functionsHit: t.fnh, fileCount: files },
  };
}

function int(s: string): number {
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
