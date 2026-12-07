import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { T2SupportedLanguage } from './types.js';

/**
 * Honest language coverage for the T2 modules. The T2 rule packs cover JavaScript, TypeScript and Python only.
 * This walk counts supported source files AND files of well-known languages the rules do NOT cover, so the runner
 * can say "not assessed: Go" instead of an empty (and misleading) clean result.
 *
 * The workspace is untrusted: names only (never contents), no symlink following, bounded entries and depth.
 */

export const T2_COVERAGE_LIMITS = { maxEntries: 50_000, maxDepth: 12 } as const;

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'venv', '.venv', 'site-packages', '__pycache__']);

const SUPPORTED: Record<string, T2SupportedLanguage> = {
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

/** Known source languages without T2 rules. Not exhaustive: an unlisted language is simply not counted. */
const UNSUPPORTED: Record<string, string> = {
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.cs': 'csharp',
  '.rs': 'rust',
  '.swift': 'swift',
  '.scala': 'scala',
  '.c': 'c',
  '.h': 'c',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.dart': 'dart',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.vue': 'vue',
  '.svelte': 'svelte',
};

export interface T2LanguageCoverage {
  supported: Partial<Record<T2SupportedLanguage, number>>;
  supportedTotal: number;
  /** language name -> file count, for languages the rules do not cover. */
  unsupported: Record<string, number>;
  unsupportedTotal: number;
  /** The walk stopped early: counts are lower bounds and absence is not proven. */
  truncated: boolean;
}

export function classifyFile(baseName: string): { supported?: T2SupportedLanguage; unsupported?: string } {
  if (/\.d\.[cm]?ts$/.test(baseName)) return {}; // declaration files hold no logic
  const dot = baseName.lastIndexOf('.');
  if (dot <= 0) return {};
  const ext = baseName.slice(dot).toLowerCase();
  const s = SUPPORTED[ext];
  if (s) return { supported: s };
  const u = UNSUPPORTED[ext];
  return u ? { unsupported: u } : {};
}

export async function scanT2Coverage(
  root: string,
  limits: { maxEntries: number; maxDepth: number } = T2_COVERAGE_LIMITS,
): Promise<T2LanguageCoverage> {
  const supported: Partial<Record<T2SupportedLanguage, number>> = {};
  const unsupported: Record<string, number> = {};
  let supportedTotal = 0;
  let unsupportedTotal = 0;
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
        if (d.isSymbolicLink()) continue; // lstat semantics: never follow links out of the workspace
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push(join(dir, d.name));
        } else if (d.isFile()) {
          const c = classifyFile(d.name);
          if (c.supported) {
            supported[c.supported] = (supported[c.supported] ?? 0) + 1;
            supportedTotal += 1;
          } else if (c.unsupported) {
            unsupported[c.unsupported] = (unsupported[c.unsupported] ?? 0) + 1;
            unsupportedTotal += 1;
          }
        }
      }
      if (truncated) break;
    }
    level = next;
  }
  if (level.length > 0) truncated = true; // directories below the depth cap were never listed
  return { supported, supportedTotal, unsupported, unsupportedTotal, truncated };
}

export type T2Applicability =
  | { kind: 'run' }
  | { kind: 'not_applicable'; reasonCode: 'no_source_files'; reason: string }
  | { kind: 'not_assessed'; reasonCode: 'language_not_supported'; reason: string };

/**
 * Decide whether the rules have anything to read.
 * - Nothing supported but known other languages present: not_assessed (the module DOES apply, we just cannot look).
 * - Nothing at all and the walk was complete: not_applicable.
 * - Nothing supported found but the walk was truncated: run anyway (absence is not proven).
 */
export function decideApplicability(cov: T2LanguageCoverage): T2Applicability {
  if (cov.supportedTotal > 0) return { kind: 'run' };
  if (cov.unsupportedTotal > 0) {
    const names = Object.keys(cov.unsupported).sort().join(', ');
    return {
      kind: 'not_assessed',
      reasonCode: 'language_not_supported',
      reason: `This check covers JavaScript, TypeScript and Python. This project's code is in ${names}, which is not assessed yet.`,
    };
  }
  if (cov.truncated) return { kind: 'run' };
  return {
    kind: 'not_applicable',
    reasonCode: 'no_source_files',
    reason: 'No JavaScript, TypeScript or Python source files were found, so these code rules have nothing to check.',
  };
}

/** Languages present but outside the rules' coverage (shown as "not assessed" next to any result). */
export function unassessedLanguages(cov: T2LanguageCoverage): string[] {
  return Object.keys(cov.unsupported).sort();
}
