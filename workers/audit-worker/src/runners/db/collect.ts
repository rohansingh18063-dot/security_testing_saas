import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeRelPath } from './text.js';
import { DB_LIMITS } from './types.js';

/**
 * Finds the schema-bearing files of an extracted workspace and reads them as DATA, within caps.
 * The workspace is untrusted: only regular files are read (symlinks and special files are skipped, never
 * followed), files over the size cap are skipped whole (never half-parsed), binary files are skipped, and
 * nothing is executed.
 */

export type CandidateKind = 'prisma' | 'sql' | 'django' | 'alembic';

export interface CandidateFile {
  /** Relative path, forward slashes. */
  path: string;
  kind: CandidateKind;
  content: string;
}

export interface CollectResult {
  files: CandidateFile[];
  /** Candidate files skipped because they exceed maxFileBytes or the total budget. */
  skippedLarge: number;
  skippedBinary: number;
  /** Candidate files whose path the ingest API would reject (control characters, backslash). */
  skippedUnsafeName: number;
  /** True when the directory walk or the file/byte budget stopped early: absence of results proves nothing. */
  truncated: boolean;
  /** ORMs recognised by file name that this module does not parse (e.g. 'typeorm'). Never "passed". */
  unsupported: string[];
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'venv', '.venv', '__pycache__', 'dist', 'build', '.next', 'site-packages', 'target', 'coverage']);

/** Classifies a relative path. Pure; exported for tests. */
export function classifyPath(rel: string): CandidateKind | 'typeorm' | null {
  const parts = rel.split('/');
  const base = parts[parts.length - 1] ?? '';
  const lower = base.toLowerCase();
  if (lower.endsWith('.prisma')) return 'prisma';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.entity.ts')) return 'typeorm';
  if (lower.endsWith('.py')) {
    const dirs = parts.slice(0, -1);
    if (dirs.includes('versions')) return 'alembic';
    // Django's own migrations folder holds generated copies of the models; the models are the source of truth.
    if (dirs.includes('migrations')) return null;
    if (lower === 'models.py' || dirs.includes('models')) return 'django';
  }
  return null;
}

/** Name-independent hint: a models.py written for SQLAlchemy (not parsed by this module). */
export function looksLikeSqlAlchemyModels(content: string): boolean {
  return /\b(?:declarative_base|DeclarativeBase|sqlalchemy)\b|\bdb\.Model\b/.test(content);
}

export async function collectSchemaFiles(root: string, signal?: AbortSignal): Promise<CollectResult> {
  const out: CandidateFile[] = [];
  const unsupported = new Set<string>();
  let skippedLarge = 0;
  let skippedBinary = 0;
  let skippedUnsafeName = 0;
  let truncated = false;
  let totalBytes = 0;
  let entries = 0;

  let level: string[] = [''];
  for (let depth = 0; level.length > 0 && depth <= DB_LIMITS.maxWalkDepth && !truncated; depth++) {
    const next: string[] = [];
    for (const rel of level) {
      if (signal?.aborted) return { files: out, skippedLarge, skippedBinary, skippedUnsafeName, truncated: true, unsupported: [...unsupported] };
      let dirents;
      try {
        dirents = await readdir(join(root, rel), { withFileTypes: true });
      } catch {
        continue; // unreadable directory: skipped
      }
      dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const d of dirents) {
        if (++entries > DB_LIMITS.maxWalkEntries) {
          truncated = true;
          break;
        }
        const childRel = rel === '' ? d.name : `${rel}/${d.name}`;
        // Dirent type of a symlink is neither file nor directory, so links are never followed or read.
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push(childRel);
          continue;
        }
        if (!d.isFile()) continue;
        const kind = classifyPath(childRel);
        if (kind === null) continue;
        // The ingest schema rejects paths with control characters or backslashes; a file name like that is skipped, not repaired.
        if (safeRelPath(childRel) === null || childRel.includes('\\')) {
          skippedUnsafeName++;
          continue;
        }
        if (kind === 'typeorm') {
          unsupported.add('typeorm');
          continue;
        }
        if (out.length >= DB_LIMITS.maxFiles) {
          truncated = true;
          continue;
        }
        try {
          const st = await lstat(join(root, childRel));
          if (!st.isFile()) continue;
          if (st.size > DB_LIMITS.maxFileBytes || totalBytes + st.size > DB_LIMITS.maxTotalBytes) {
            skippedLarge++;
            continue;
          }
          const buf = await readFile(join(root, childRel));
          if (buf.subarray(0, 8192).includes(0)) {
            skippedBinary++;
            continue;
          }
          totalBytes += buf.length;
          out.push({ path: childRel, kind, content: buf.toString('utf8') });
        } catch {
          // vanished or unreadable: skipped
        }
      }
      if (truncated) break;
    }
    level = next;
  }
  if (level.length > 0 && !truncated) truncated = true; // stopped at maxWalkDepth with directories left unvisited
  return { files: out, skippedLarge, skippedBinary, skippedUnsafeName, truncated, unsupported: [...unsupported] };
}
