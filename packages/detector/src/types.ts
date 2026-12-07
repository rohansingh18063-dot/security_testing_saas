/**
 * Read-only view of a source tree. The detector never touches the real disk
 * directly, so it can run on a directory, an extracted snapshot or an in-memory map.
 */
export interface DetectorFs {
  /** Every regular file (no symlinks), as forward-slash paths relative to the root. */
  listFiles(): Promise<{ path: string; size: number }[]>;
  /** Text content, truncated to maxBytes. null when missing, binary, unreadable or refused. */
  readText(path: string, maxBytes: number): Promise<string | null>;
  /** Optional: how many entries the fs itself skipped (symlinks, ignored dirs, cap). */
  skippedCount?(): number;
}

/** Directory names never descended into, by dirFs and again by detectStack. */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '__pycache__',
  '.venv',
]);

export const MAX_FILES = 50_000;
/** Per-file read cap (1 MiB). */
export const MAX_READ_BYTES = 1024 * 1024;

export type Confidence = 'high' | 'medium' | 'low';

/** Evidence arrays hold at most this many relative paths. */
export const MAX_EVIDENCE = 5;

/** Deduplicate, sort, cap. Keeps output deterministic. */
export function evidenceList(paths: Iterable<string>): string[] {
  return [...new Set(paths)].sort().slice(0, MAX_EVIDENCE);
}

export function baseName(p: string): string {
  const i = p.lastIndexOf('/');
  return i === -1 ? p : p.slice(i + 1);
}

export function dirName(p: string): string {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}
