import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Language and framework detection for the breadth rule packs (Java/Spring, Go). Complements
 * appsec/language-scan.ts, which only knows JS/TS/Python and would answer "not applicable" for a Java or Go project.
 *
 * The workspace is untrusted data. This walker lists names, never follows symlinks, is bounded in entries and depth,
 * and reads at most MAX_MANIFEST_BYTES of a few well-known build files to see framework names. It never executes
 * anything and never returns file contents, only booleans and counts.
 */

export const BREADTH_SCAN_LIMITS = { maxEntries: 50_000, maxDepth: 12, maxManifestBytes: 262_144 } as const;

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'target', 'build', '.gradle', '.idea']);

export type BreadthSourceLanguage = 'java' | 'go' | 'python';

export interface BreadthScan {
  counts: Partial<Record<BreadthSourceLanguage, number>>;
  /** True when pom.xml / build.gradle(.kts) mentions spring-boot or springframework. */
  spring: boolean;
  /** True when a go.mod exists. */
  goModule: boolean;
  /** True when a Python manifest (pyproject.toml, requirements*.txt, setup.py, Pipfile) exists. */
  pythonProject: boolean;
  /** Lower bound only when true: the walk stopped early, so absence proves nothing. */
  truncated: boolean;
}

export function breadthLanguageOfFile(baseName: string): BreadthSourceLanguage | null {
  if (/_test\.go$/.test(baseName)) return null; // test files are not product code
  const dot = baseName.lastIndexOf('.');
  if (dot <= 0) return null;
  switch (baseName.slice(dot).toLowerCase()) {
    case '.java':
      return 'java';
    case '.go':
      return 'go';
    case '.py':
      return 'python';
    default:
      return null;
  }
}

const JAVA_MANIFESTS = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts']);
const PY_MANIFESTS = /^(pyproject\.toml|setup\.py|setup\.cfg|Pipfile|requirements[\w.-]*\.txt)$/;

async function readHead(path: string, max: number): Promise<string> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    const { bytesRead } = await fh.read(buf, 0, max, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

/** Walks `root` breadth-first within the limits. Unreadable directories and files are skipped. */
export async function scanBreadth(root: string, limits: { [K in keyof typeof BREADTH_SCAN_LIMITS]: number } = BREADTH_SCAN_LIMITS): Promise<BreadthScan> {
  const counts: Partial<Record<BreadthSourceLanguage, number>> = {};
  let spring = false;
  let goModule = false;
  let pythonProject = false;
  let truncated = false;
  let entries = 0;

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
        if (d.isSymbolicLink()) continue; // Dirent reflects lstat: symlinks are skipped
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) next.push(join(dir, d.name));
          continue;
        }
        if (!d.isFile()) continue;
        const lang = breadthLanguageOfFile(d.name);
        if (lang) counts[lang] = (counts[lang] ?? 0) + 1;
        if (d.name === 'go.mod') goModule = true;
        if (PY_MANIFESTS.test(d.name)) pythonProject = true;
        if (!spring && JAVA_MANIFESTS.has(d.name)) {
          try {
            const head = await readHead(join(dir, d.name), limits.maxManifestBytes);
            if (/spring-boot|springframework/i.test(head)) spring = true;
          } catch {
            /* unreadable manifest: framework simply not detected */
          }
        }
      }
      if (truncated) break;
    }
    level = next;
  }
  if (level.length > 0) truncated = true; // directories below the depth cap were never listed

  return { counts, spring, goModule, pythonProject, truncated };
}

export type BreadthApplicability =
  | { applicable: true; languages: BreadthSourceLanguage[] }
  | { applicable: false; reasonCode: 'no_java_or_go_source'; reason: string };

/**
 * Whether the Java/Go rule packs have anything to look at. "Not applicable" is only returned when the walk was
 * complete: a truncated walk with no Java/Go files is NOT proof of absence, so it stays applicable (and the
 * scanner decides).
 */
export function breadthApplicability(scan: BreadthScan): BreadthApplicability {
  const langs = (['java', 'go'] as const).filter((l) => (scan.counts[l] ?? 0) > 0);
  if (langs.length === 0 && !scan.truncated) {
    return {
      applicable: false,
      reasonCode: 'no_java_or_go_source',
      reason: 'No Java or Go source files were found, so the Java and Go rule packs have nothing to check.',
    };
  }
  return { applicable: true, languages: langs };
}
