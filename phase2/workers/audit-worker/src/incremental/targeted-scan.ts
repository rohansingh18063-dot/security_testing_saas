// Incremental scans (Phase 2, workstream D): build the target list file mounted into the semgrep container.
// No shell is involved anywhere: the file is written with fs, mounted read-only, and read by
// workers/scanners/semgrep/targets.sh, which treats every line as data.
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_TARGET_FILES, isSafeRelativePath } from './changed-files.js';

/** Where the directory holding the list is mounted inside the scanner container. */
export const TARGETS_CONTAINER_DIR = '/targets';
/** File name inside that directory; targets.sh looks for exactly this name. */
export const TARGETS_FILE_NAME = 'files.txt';

export class TargetListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetListError';
  }
}

/**
 * Validate and normalise the list: every path must be a safe relative path, no duplicates are kept,
 * the count is bounded. Throws TargetListError rather than silently dropping a path (a dropped path would
 * be an unscanned file, which must not look like a scanned one). The error message never contains a path.
 */
export function validateTargets(paths: readonly string[], max: number = MAX_TARGET_FILES): string[] {
  if (paths.length > max) throw new TargetListError('too many target files');
  const seen = new Set<string>();
  for (const p of paths) {
    if (!isSafeRelativePath(p)) throw new TargetListError('a target path is not a safe relative path');
    seen.add(p);
  }
  return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The text written to files.txt: one path per line, trailing newline. Paths cannot contain newlines (validated). */
export function renderTargetsFile(paths: readonly string[]): string {
  return paths.length === 0 ? '' : paths.join('\n') + '\n';
}

export interface PreparedTargets {
  /** Host directory to pass as an extra (read-only) mount at TARGETS_CONTAINER_DIR. */
  hostDir: string;
  containerDir: typeof TARGETS_CONTAINER_DIR;
  count: number;
}

/**
 * Write <jobDir>/targets/files.txt. The container user (65532) only needs to read it, so the directory is
 * 0755 and the file 0644; it holds file names only, no file contents.
 * Use: extraMounts: [{ host: prepared.hostDir, container: prepared.containerDir }, rules mount].
 * The caller must not start a container when count is 0 (nothing to scan; see integration note).
 */
export async function prepareTargets(jobDir: string, paths: readonly string[]): Promise<PreparedTargets> {
  const clean = validateTargets(paths);
  const hostDir = join(jobDir, 'targets');
  await mkdir(hostDir, { recursive: true, mode: 0o755 });
  await chmod(hostDir, 0o755);
  const file = join(hostDir, TARGETS_FILE_NAME);
  await writeFile(file, renderTargetsFile(clean), { mode: 0o644 });
  await chmod(file, 0o644);
  return { hostDir, containerDir: TARGETS_CONTAINER_DIR, count: clean.length };
}
