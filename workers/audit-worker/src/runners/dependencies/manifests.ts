import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Finds dependency manifests and lockfiles in the extracted workspace.
 *
 * The workspace is untrusted data: this only lists names (never reads or runs anything), never follows
 * symlinks (a symlink is neither descended into nor classified) and is bounded in entries and depth.
 */

export const MANIFEST_LIMITS = { maxEntries: 50_000, maxDepth: 12 } as const;

const SKIP_DIRS = new Set(['node_modules', '.git']);

export type EcosystemName = 'npm' | 'pypi';

export interface EcosystemFiles {
  name: EcosystemName;
  /** Declared-dependency files (a manifest alone does not give exact versions). Relative, '/'-separated, sorted. */
  manifests: string[];
  /** Files from which Trivy resolves exact versions. Relative, '/'-separated, sorted. */
  lockfiles: string[];
}

export interface ManifestScan {
  ecosystems: EcosystemFiles[];
  /** True when the walk stopped at maxEntries: some manifests may be missing from the result. */
  truncated: boolean;
}

export type FileRole = 'manifest' | 'lockfile';

/**
 * Classifies one file name. Returns null for anything that is not a dependency file.
 * requirements*.txt counts as a lockfile because Trivy resolves exact versions from pinned entries
 * in it (CONTRACT). If it has no pinned entries Trivy reports nothing for pypi and the runner then
 * marks the ecosystem as not assessed, so this classification never produces a false "assessed".
 */
export function classifyDependencyFile(baseName: string): { ecosystem: EcosystemName; role: FileRole } | null {
  switch (baseName) {
    case 'package.json':
      return { ecosystem: 'npm', role: 'manifest' };
    case 'package-lock.json':
    case 'npm-shrinkwrap.json':
    case 'yarn.lock':
    case 'pnpm-lock.yaml':
      return { ecosystem: 'npm', role: 'lockfile' };
    case 'Pipfile':
    case 'pyproject.toml':
      return { ecosystem: 'pypi', role: 'manifest' };
    case 'Pipfile.lock':
    case 'poetry.lock':
    case 'uv.lock':
      return { ecosystem: 'pypi', role: 'lockfile' };
  }
  if (/^requirements[A-Za-z0-9._-]*\.txt$/.test(baseName)) return { ecosystem: 'pypi', role: 'lockfile' };
  return null;
}

/** Walks `root` breadth-first within the limits. Unreadable directories are skipped (not an error). */
export async function findManifests(
  root: string,
  limits: { maxEntries: number; maxDepth: number } = MANIFEST_LIMITS,
): Promise<ManifestScan> {
  const found: Record<EcosystemName, { manifests: string[]; lockfiles: string[] }> = {
    npm: { manifests: [], lockfiles: [] },
    pypi: { manifests: [], lockfiles: [] },
  };
  let entries = 0;
  let truncated = false;

  let level: { abs: string; rel: string }[] = [{ abs: root, rel: '' }];
  for (let depth = 0; level.length > 0 && depth <= limits.maxDepth && !truncated; depth++) {
    const next: { abs: string; rel: string }[] = [];
    for (const dir of level) {
      let dirents;
      try {
        dirents = await readdir(dir.abs, { withFileTypes: true });
      } catch {
        continue;
      }
      // Sorted so truncation (and therefore the result) is deterministic.
      dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const d of dirents) {
        entries += 1;
        if (entries > limits.maxEntries) {
          truncated = true;
          break;
        }
        // Dirent type comes from lstat semantics: a symlink reports isSymbolicLink() and neither isFile() nor isDirectory().
        if (d.isSymbolicLink()) continue;
        const rel = dir.rel === '' ? d.name : `${dir.rel}/${d.name}`;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push({ abs: join(dir.abs, d.name), rel });
        } else if (d.isFile()) {
          const c = classifyDependencyFile(d.name);
          if (c) found[c.ecosystem][c.role === 'manifest' ? 'manifests' : 'lockfiles'].push(rel);
        }
      }
      if (truncated) break;
    }
    level = next;
  }
  // Directories below the depth cap were never listed: the result is a lower bound, not proof of absence.
  if (level.length > 0) truncated = true;

  const ecosystems: EcosystemFiles[] = [];
  for (const name of ['npm', 'pypi'] as const) {
    const f = found[name];
    if (f.manifests.length === 0 && f.lockfiles.length === 0) continue;
    ecosystems.push({ name, manifests: f.manifests.sort(), lockfiles: f.lockfiles.sort() });
  }
  return { ecosystems, truncated };
}
