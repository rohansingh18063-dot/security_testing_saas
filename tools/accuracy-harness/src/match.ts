import type { NormalizedFinding } from '@audit/shared';

/** Max line distance for a finding to match a ground-truth issue (fixtures/README.md). */
export const LINE_TOLERANCE = 3;

/** Dependency module: matches on file + package name instead of line. */
export const DEPENDENCY_MODULE = '05';

// Shapes mirror fixtures/ground-truth.schema.json.
export interface GroundTruthIssue {
  id: string;
  moduleId: string;
  category: string;
  cwe?: string[];
  file: string;
  line?: number;
  package?: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  confirmed: boolean;
  notes?: string;
  /** Optional per-issue overrides (A4 owns the schema; see docs). */
  language?: string;
  split?: 'dev' | 'holdout';
}

export interface LookAlike {
  id: string;
  moduleId: string;
  file: string;
  line: number;
  why: string;
}

export interface GroundTruth {
  fixture: string;
  kind: 'vulnerable' | 'safe';
  language: 'javascript' | 'typescript' | 'python' | (string & {});
  /** dev: rules may be tuned against it. holdout: scored only. Absent = treated as dev. */
  split?: 'dev' | 'holdout';
  issues: GroundTruthIssue[];
  lookAlikes: LookAlike[];
}

export interface MatchedPair {
  issue: GroundTruthIssue;
  finding: NormalizedFinding;
}

export interface LookAlikeHit {
  lookAlike: LookAlike;
  finding: NormalizedFinding;
}

export interface MatchResult {
  /** Issue/finding pairs. Includes pairs for unconfirmed issues (check issue.confirmed). */
  matched: MatchedPair[];
  /** Confirmed issues no finding matched (false negatives). */
  missedConfirmed: GroundTruthIssue[];
  /** Unconfirmed issues no finding matched. Not counted against recall. */
  missedUnconfirmed: GroundTruthIssue[];
  /** Findings matching no issue (false positives), including look-alike hits and duplicates. */
  unmatchedFindings: NormalizedFinding[];
  /** Subset of unmatchedFindings that hit a look-alike. */
  lookAlikeHits: LookAlikeHit[];
  /**
   * Module 05 only: further advisories for a package that already matched a ground-truth issue.
   * One vulnerable package normally carries several advisories; the ground truth lists the package
   * once, so these are the same issue, not false positives. Not counted in precision or recall.
   */
  extraAdvisories: NormalizedFinding[];
}

const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '');

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when the package name appears as a whole token in the finding's title or description. */
export function mentionsPackage(finding: NormalizedFinding, pkg: string): boolean {
  const text = `${finding.title} ${finding.description ?? ''}`.toLowerCase();
  const re = new RegExp(`(^|[^a-z0-9_.-])${escapeRegExp(pkg.toLowerCase())}($|[^a-z0-9_-])`);
  return re.test(text);
}

const dirOf = (p: string): string => {
  const n = normPath(p);
  const i = n.lastIndexOf('/');
  return i < 0 ? '' : n.slice(0, i);
};

/** Package name from the structured field when the finding has one (module 05), else undefined. */
const structuredPackageName = (finding: NormalizedFinding): string | undefined =>
  (finding as { package?: { name?: string } }).package?.name;

/**
 * Line distance between a finding and an issue, or null when they do not match.
 * Module 05 returns 0 when the package names are equal (case-insensitive) and the file
 * directories are equal, so a lockfile finding matches a manifest issue and vice versa.
 * Lines are not used.
 */
export function issueDistance(issue: GroundTruthIssue, finding: NormalizedFinding): number | null {
  if (finding.moduleId !== issue.moduleId) return null;
  if (finding.file === undefined) return null;
  if (issue.moduleId === DEPENDENCY_MODULE) {
    if (issue.package === undefined || dirOf(finding.file) !== dirOf(issue.file)) return null;
    const name = structuredPackageName(finding);
    const same =
      name !== undefined
        ? name.toLowerCase() === issue.package.toLowerCase()
        : mentionsPackage(finding, issue.package);
    return same ? 0 : null;
  }
  if (normPath(finding.file) !== normPath(issue.file)) return null;
  if (issue.line === undefined) return 0; // ground truth has no line: file match only
  if (finding.line === undefined) return null;
  const d = Math.abs(finding.line - issue.line);
  return d <= LINE_TOLERANCE ? d : null;
}

export function hitsLookAlike(look: LookAlike, finding: NormalizedFinding): boolean {
  return (
    finding.moduleId === look.moduleId &&
    finding.file !== undefined &&
    normPath(finding.file) === normPath(look.file) &&
    finding.line !== undefined &&
    Math.abs(finding.line - look.line) <= LINE_TOLERANCE
  );
}

/**
 * Match findings to ground truth. Each issue is matched at most once (closest finding wins) and
 * each finding is used at most once; confirmed issues are matched before unconfirmed ones so
 * an unconfirmed issue never steals a finding from a confirmed one.
 */
export function matchFixture(gt: GroundTruth, findings: NormalizedFinding[]): MatchResult {
  const used = new Set<number>();
  const matched: MatchedPair[] = [];
  const missedConfirmed: GroundTruthIssue[] = [];
  const missedUnconfirmed: GroundTruthIssue[] = [];

  const ordered = [...gt.issues.filter((i) => i.confirmed), ...gt.issues.filter((i) => !i.confirmed)];
  for (const issue of ordered) {
    let best = -1;
    let bestDist = Infinity;
    findings.forEach((f, idx) => {
      if (used.has(idx)) return;
      const d = issueDistance(issue, f);
      if (d !== null && d < bestDist) {
        best = idx;
        bestDist = d;
      }
    });
    if (best >= 0) {
      used.add(best);
      matched.push({ issue, finding: findings[best]! });
    } else if (issue.confirmed) {
      missedConfirmed.push(issue);
    } else {
      missedUnconfirmed.push(issue);
    }
  }

  const unmatchedFindings: NormalizedFinding[] = [];
  const lookAlikeHits: LookAlikeHit[] = [];
  const extraAdvisories: NormalizedFinding[] = [];
  findings.forEach((f, idx) => {
    if (used.has(idx)) return;
    if (
      f.moduleId === DEPENDENCY_MODULE &&
      matched.some((m) => m.issue.moduleId === DEPENDENCY_MODULE && issueDistance(m.issue, f) !== null)
    ) {
      extraAdvisories.push(f);
      return;
    }
    unmatchedFindings.push(f);
    const look = gt.lookAlikes.find((l) => hitsLookAlike(l, f));
    if (look) lookAlikeHits.push({ lookAlike: look, finding: f });
  });

  return { matched, missedConfirmed, missedUnconfirmed, unmatchedFindings, lookAlikeHits, extraAdvisories };
}
