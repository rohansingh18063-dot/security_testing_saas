import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Counts JS/TS and Python source files in the extracted workspace so the AppSec runner can answer
 * "not applicable" honestly when there is nothing semgrep's rules cover.
 *
 * The workspace is untrusted data: this only lists names (never reads file contents), never follows
 * symlinks and is bounded in entries and depth (same approach as dependencies/manifests.ts).
 */

export const LANGUAGE_SCAN_LIMITS = { maxEntries: 50_000, maxDepth: 12 } as const;

const SKIP_DIRS = new Set(['node_modules', '.git']);

export type AppSecLanguage = 'javascript' | 'typescript' | 'python';

const EXT_TO_LANGUAGE: Record<string, AppSecLanguage> = {
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.py': 'python',
};

export interface LanguageScan {
  /** Language -> file count (only languages with at least one file). */
  counts: Partial<Record<AppSecLanguage, number>>;
  /** Total number of matching source files. */
  total: number;
  /** Sorted language names present. */
  languages: AppSecLanguage[];
  /** True when the walk stopped at maxEntries: counts are a lower bound (never turns "found" into "none"). */
  truncated: boolean;
}

/** Language of a file name, or null. TypeScript declaration files (.d.ts) are not counted: they hold no logic. */
export function languageOfFile(baseName: string): AppSecLanguage | null {
  if (/\.d\.[cm]?ts$/.test(baseName)) return null;
  const dot = baseName.lastIndexOf('.');
  if (dot <= 0) return null; // no extension, or a dotfile such as ".js"
  return EXT_TO_LANGUAGE[baseName.slice(dot).toLowerCase()] ?? null;
}

/** Walks `root` breadth-first within the limits. Unreadable directories are skipped. */
export async function scanLanguages(
  root: string,
  limits: { maxEntries: number; maxDepth: number } = LANGUAGE_SCAN_LIMITS,
): Promise<LanguageScan> {
  const counts: Partial<Record<AppSecLanguage, number>> = {};
  let total = 0;
  let entries = 0;
  let truncated = false;

  let level: string[] = [root];
  for (let depth = 0; level.length > 0 && depth <= limits.maxDepth && !truncated; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      let dirents;
      try {
        dirents = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of dirents) {
        entries += 1;
        if (entries > limits.maxEntries) {
          truncated = true;
          break;
        }
        // Dirent reflects lstat: a symlink is neither isFile() nor isDirectory(), so it is skipped.
        if (d.isSymbolicLink()) continue;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push(join(dir, d.name));
        } else if (d.isFile()) {
          const lang = languageOfFile(d.name);
          if (lang) {
            counts[lang] = (counts[lang] ?? 0) + 1;
            total += 1;
          }
        }
      }
      if (truncated) break;
    }
    level = next;
  }
  // Directories below the depth cap were never listed: counts are a lower bound, never proof of absence.
  if (level.length > 0) truncated = true;

  return { counts, total, languages: (Object.keys(counts) as AppSecLanguage[]).sort(), truncated };
}
