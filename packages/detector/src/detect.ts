import type { DetectionResult } from '@audit/shared';
import { detectFrameworks, type FrameworkHit } from './rules/frameworks.js';
import { detectInfra } from './rules/infra.js';
import { detectLanguages } from './rules/languages.js';
import { loadManifests, type Manifests } from './rules/manifests.js';
import { detectMonorepo } from './rules/monorepo.js';
import { detectPackageManagers } from './rules/packageManagers.js';
import { detectUnsupported } from './rules/unsupported.js';
import { IGNORED_DIRS, MAX_FILES, type DetectorFs } from './types.js';

export const DETECTOR_VERSION = '1.0.0';

const WEB_FRAMEWORKS = new Set(['next', 'react', 'vue', 'angular', 'vite']);
const API_FRAMEWORKS = new Set(['express', 'fastify', 'koa', 'nestjs', 'flask', 'django', 'fastapi']);
const PY_SCRIPTS_RE = /console_scripts|\[project\.scripts\]|\[tool\.poetry\.scripts\]/;
const PY_PACKAGING_FILES = ['setup.py', 'setup.cfg'];

function normalisePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function isIgnored(p: string): boolean {
  return p.split('/').some((seg) => IGNORED_DIRS.has(seg));
}

/**
 * projectType heuristic, in priority order: web-app, api, cli, library, unknown.
 * It only looks at the root manifests; 'unknown' is returned whenever nothing matches.
 */
async function classifyProject(
  fs: DetectorFs,
  paths: readonly string[],
  manifests: Manifests,
  frameworks: FrameworkHit[],
): Promise<DetectionResult['projectType']> {
  if (frameworks.some((f) => WEB_FRAMEWORKS.has(f.name) && f.name !== 'vite')) return 'web-app';
  if (frameworks.some((f) => API_FRAMEWORKS.has(f.name))) return 'api';
  if (frameworks.some((f) => f.name === 'vite')) return 'web-app';

  const rootPkg = manifests.packageJsons.find((p) => p.path === 'package.json')?.data;
  if (rootPkg && rootPkg.bin) return 'cli';
  const rootPy = manifests.pyManifests.filter((m) => m.dir === '' && m.kind === 'pyproject');
  let pyText = rootPy.map((m) => m.text).join('\n');
  for (const f of PY_PACKAGING_FILES) {
    if (paths.includes(f)) pyText += `\n${(await fs.readText(f, 128 * 1024)) ?? ''}`;
  }
  if (pyText && PY_SCRIPTS_RE.test(pyText)) return 'cli';

  if (rootPkg && (rootPkg.main || rootPkg.module || rootPkg.exports || rootPkg.types) && rootPkg.private !== true) {
    return 'library';
  }
  if (PY_PACKAGING_FILES.some((f) => paths.includes(f)) || /\[build-system\]/.test(pyText)) return 'library';
  return 'unknown';
}

/** Static stack detection. Reads manifests as data only; never executes anything from the tree. */
export async function detectStack(fs: DetectorFs): Promise<DetectionResult> {
  const listed = await fs.listFiles();
  let skipped = fs.skippedCount?.() ?? 0;

  const seen = new Set<string>();
  const paths: string[] = [];
  for (const f of listed) {
    const p = normalisePath(f.path);
    if (!p || seen.has(p)) continue;
    if (isIgnored(p) || paths.length >= MAX_FILES) {
      skipped++;
      continue;
    }
    seen.add(p);
    paths.push(p);
  }
  paths.sort();

  const manifests = await loadManifests(fs, paths);
  const languages = detectLanguages(paths);
  const frameworks = detectFrameworks(manifests, paths);
  const packageManagers = detectPackageManagers(paths);
  const infra = await detectInfra(fs, paths);
  const monorepo = await detectMonorepo(fs, paths, manifests);
  const unsupported = detectUnsupported(paths);
  const projectType = await classifyProject(fs, paths, manifests, frameworks);

  // Things seen but not classifiable are reported explicitly instead of being dropped.
  const unknown: string[] = [];
  for (const p of manifests.unparsable) unknown.push(`${p} could not be parsed`);
  const jsFrameworkSeen = frameworks.some((f) => f.language !== 'python');
  const pkgOk = manifests.packageJsons.filter((p) => p.data !== null);
  if (pkgOk.length > 0 && !jsFrameworkSeen) unknown.push('package.json found but no recognised framework');
  if (manifests.pyManifests.length > 0 && !frameworks.some((f) => f.language === 'python')) {
    unknown.push('Python manifest found but no recognised framework');
  }
  if (languages.length === 0 && unsupported.length === 0 && paths.length > 0) {
    unknown.push('No source files in a supported or known unsupported language were found');
  }
  if (paths.length === 0) unknown.push('No files to scan');

  return {
    detectorVersion: DETECTOR_VERSION,
    languages,
    frameworks,
    packageManagers,
    infra,
    monorepo,
    projectType,
    stats: { filesScanned: paths.length, filesSkipped: skipped },
    unsupported,
    unknown: [...new Set(unknown)].sort().map((note) => ({ note })),
  };
}
