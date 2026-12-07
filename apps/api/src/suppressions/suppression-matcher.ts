import { suppressionMatches } from '@audit/shared';

export interface ActiveSuppression {
  id: string;
  scope: 'finding' | 'rule_in_path';
  fingerprint: string | null;
  rule_id: string | null;
  path_glob: string | null;
  reason: string;
  expires_at: Date | null;
  created_at: Date;
}

export interface MatchableFinding {
  fingerprint: string;
  rule_id: string;
  /** Path of the occurrence in the audit being finished; null when the finding has no file. */
  file_path: string | null;
}

/**
 * Picks the suppression that applies to a finding, using the single shared rule (suppressionMatches in
 * @audit/shared: expired never matches, a path rule cannot claim a finding without a file). Preference order, so
 * the result never depends on row order:
 *  1. a 'finding' suppression (an exact decision about this very finding);
 *  2. a 'rule_in_path' suppression.
 * Among several of the same kind the OLDEST wins (created_at, then id).
 * The SQL that loads the suppressions already drops expired rows; the shared rule re-checks as a second line.
 */
export function pickSuppression(f: MatchableFinding, candidates: ActiveSuppression[], nowMs: number = Date.now()): ActiveSuppression | null {
  const rank = (s: ActiveSuppression) => (s.scope === 'finding' ? 0 : 1);
  const order = (a: ActiveSuppression, b: ActiveSuppression) =>
    rank(a) - rank(b) || a.created_at.getTime() - b.created_at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const hits = candidates.filter((s) =>
    suppressionMatches(
      { scope: s.scope, fingerprint: s.fingerprint, ruleId: s.rule_id, pathGlob: s.path_glob, expiresAt: s.expires_at },
      { fingerprint: f.fingerprint, ruleId: f.rule_id, filePath: f.file_path },
      nowMs,
    ),
  );
  return hits.sort(order)[0] ?? null;
}
