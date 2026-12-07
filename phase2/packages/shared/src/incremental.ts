// Incremental scan support table and pure helpers (Phase 2, workstream D).
// Rule: a module that is NOT listed here as true ALWAYS runs fully. Incremental is an optimisation that must
// give the same findings as a full scan; only modules where that has been shown (equivalence test) are listed.

/**
 * '01' (application security, Semgrep) is per-file in the community engine, so a scan restricted to changed
 * files plus carried-over findings of unchanged files is expected to equal a full scan (see the equivalence
 * spec in workers/audit-worker). Other modules look across files (dependencies, secrets history, infra
 * relationships, graphs) or at the whole tree and are not listed.
 */
export const INCREMENTAL_MODULES: Readonly<Record<string, boolean>> = { '01': true };

/** True only for modules explicitly listed as true. Prototype keys ('constructor', '__proto__') are false. */
export function supportsIncremental(moduleId: string): boolean {
  return Object.prototype.hasOwnProperty.call(INCREMENTAL_MODULES, moduleId) && INCREMENTAL_MODULES[moduleId] === true;
}

export interface IncrementalDecisionInput {
  moduleId: string;
  /** Previous snapshot of the same project with a completed, successfully assessed run of this module. */
  hasPreviousAssessedRun: boolean;
  /** Manifests of BOTH snapshots exist. */
  hasBothManifests: boolean;
  /** Rule pack / scanner image / config differ from the previous run (carried-over results would be stale). */
  rulesOrScannerChanged: boolean;
  /** The user asked for a full scan. */
  forceFull: boolean;
}

export type IncrementalDecision = { mode: 'full' | 'incremental'; reason: string };

/** Decide full vs incremental. Anything doubtful is 'full'. */
export function decideScanMode(i: IncrementalDecisionInput): IncrementalDecision {
  if (!supportsIncremental(i.moduleId)) return { mode: 'full', reason: 'module_not_incremental' };
  if (i.forceFull) return { mode: 'full', reason: 'full_scan_requested' };
  if (!i.hasPreviousAssessedRun) return { mode: 'full', reason: 'no_previous_assessed_run' };
  if (!i.hasBothManifests) return { mode: 'full', reason: 'no_file_manifest' };
  if (i.rulesOrScannerChanged) return { mode: 'full', reason: 'rules_or_scanner_changed' };
  return { mode: 'incremental', reason: 'eligible' };
}

/**
 * Combine a previous run's findings with a targeted scan.
 * Kept: previous findings whose file is neither changed nor removed. Dropped: previous findings of changed or
 * removed files (the targeted scan re-reports whatever still applies) and previous findings without a file
 * path (cannot be attributed to a file, so they are not carried over; a module that emits such findings must
 * not be listed in INCREMENTAL_MODULES). Result is previous-kept plus fresh, sorted by
 * (filePath, line, ruleId) for a deterministic comparison.
 */
export function mergeIncrementalFindings<T extends { filePath: string | null; line?: number | null; ruleId: string }>(
  previous: readonly T[],
  fresh: readonly T[],
  changedOrRemoved: ReadonlySet<string>,
): T[] {
  const kept = previous.filter((f) => f.filePath !== null && !changedOrRemoved.has(f.filePath));
  const out = [...kept, ...fresh];
  const key = (f: T) => f.filePath ?? '';
  return out.sort(
    (a, b) =>
      (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0),
  );
}
