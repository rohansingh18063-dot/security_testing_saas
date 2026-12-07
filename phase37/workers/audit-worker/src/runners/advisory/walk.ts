import { lstat, open, readdir } from 'node:fs/promises';
import { join, posix, sep } from 'node:path';

/**
 * Bounded, read-only walk over the extracted snapshot for the advisory runners. The workspace is UNTRUSTED data:
 * nothing here executes, imports or follows anything from it. Symlinks are never followed (a link could point out of
 * the workspace), special files are skipped, and every dimension is capped so a hostile upload cannot exhaust memory
 * or time. Hitting any cap sets `truncated`, and callers must then NOT treat "nothing found" as absence.
 */
export const WALK_LIMITS = {
  maxFiles: 4000,
  maxFileBytes: 256 * 1024,
  maxTotalBytes: 48 * 1024 * 1024,
  maxDepth: 12,
} as const;

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'vendor', 'coverage', '.venv', 'venv', '__pycache__', 'target', '.terraform']);
const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.java', '.kt', '.php', '.cs', '.rs',
  '.sql', '.prisma', '.graphql', '.json', '.yml', '.yaml', '.tf', '.tfvars', '.sh', '.bash', '.toml', '.html', '.env.example',
]);
const TEXT_NAMES = new Set(['Dockerfile', 'Makefile', 'Procfile', 'docker-compose.yml', 'docker-compose.yaml']);

export interface WalkedFile {
  /** Workspace-relative, forward slashes, never starts with '/' or contains '..'. */
  path: string;
  text: string;
}

export interface WalkResult {
  files: WalkedFile[];
  truncated: boolean;
  skippedLarge: number;
}

function isTextCandidate(name: string): boolean {
  if (TEXT_NAMES.has(name) || /^Dockerfile(\.|$)/.test(name) || /^docker-compose.*\.ya?ml$/.test(name)) return true;
  const dot = name.lastIndexOf('.');
  return dot >= 0 && TEXT_EXT.has(name.slice(dot).toLowerCase());
}

/** Reads at most maxFileBytes; a NUL byte means binary, so the file is dropped. */
async function readText(abs: string): Promise<string | null> {
  const fh = await open(abs, 'r');
  try {
    const buf = Buffer.alloc(WALK_LIMITS.maxFileBytes);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) return null;
    return slice.toString('utf8');
  } finally {
    await fh.close();
  }
}

export async function walkWorkspace(root: string, signal: AbortSignal): Promise<WalkResult> {
  const files: WalkedFile[] = [];
  let truncated = false;
  let skippedLarge = 0;
  let total = 0;

  async function visit(dirAbs: string, relParts: string[], depth: number): Promise<void> {
    if (signal.aborted || truncated) return;
    if (depth > WALK_LIMITS.maxDepth) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch {
      return; // unreadable directory: skip, never fail the module on one folder
    }
    entries.sort((a, b) => a.name.localeCompare(b.name)); // deterministic order => reproducible truncation
    for (const e of entries) {
      if (signal.aborted) return;
      if (e.isSymbolicLink()) continue;
      const abs = join(dirAbs, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        await visit(abs, [...relParts, e.name], depth + 1);
        if (truncated) return;
      } else if (e.isFile() && isTextCandidate(e.name)) {
        if (files.length >= WALK_LIMITS.maxFiles || total >= WALK_LIMITS.maxTotalBytes) {
          truncated = true;
          return;
        }
        try {
          // lstat again: the entry type can race with the listing; never read through a link.
          const st = await lstat(abs);
          if (!st.isFile()) continue;
          if (st.size > WALK_LIMITS.maxFileBytes) skippedLarge++; // read the first slice only, but say so
          const text = await readText(abs);
          if (text === null) continue;
          total += Math.min(st.size, WALK_LIMITS.maxFileBytes);
          files.push({ path: [...relParts, e.name].join(posix.sep).split(sep).join(posix.sep), text });
        } catch {
          continue;
        }
      }
    }
  }

  await visit(root, [], 0);
  // A file larger than the read cap was only partly scanned: treat the scan as incomplete too.
  return { files, truncated: truncated || skippedLarge > 0, skippedLarge };
}
