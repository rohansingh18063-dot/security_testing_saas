import { baseName, dirName, type DetectorFs } from '../types.js';

/** Defensive caps: manifests are parsed as data, never executed. */
const MANIFEST_MAX_BYTES = 256 * 1024;
const MAX_PACKAGE_JSONS = 100;
const MAX_PY_MANIFESTS = 50;

export interface PackageJsonInfo {
  path: string;
  dir: string;
  /** null when the file could not be parsed. */
  data: Record<string, unknown> | null;
  deps: Set<string>;
}

export interface PyManifestInfo {
  path: string;
  dir: string;
  kind: 'requirements' | 'pyproject' | 'pipfile';
  text: string;
  /** Lowercased, normalised (_ -> -) distribution names found. */
  names: Set<string>;
}

export interface Manifests {
  packageJsons: PackageJsonInfo[];
  pyManifests: PyManifestInfo[];
  /** package.json paths that failed to parse. */
  unparsable: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function normName(n: string): string {
  return n.toLowerCase().replace(/[_.]/g, '-');
}

/** requirements.txt: one requirement per line, first token is the name. */
function parseRequirements(text: string): Set<string> {
  const names = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(line);
    if (m) names.add(normName(m[1] as string));
  }
  return names;
}

/**
 * pyproject.toml / Pipfile without a TOML parser: a name counts only when it starts a
 * quoted string ("flask>=2") or starts a line (flask = "*"). Cheap and conservative.
 */
function parseTomlish(text: string): Set<string> {
  const names = new Set<string>();
  const re = /(?:^|["'])[ \t]*([A-Za-z][A-Za-z0-9._-]*)[ \t]*(?:\[[^\]\n]*\])?[ \t]*(?:[<>=!~;"',\s]|$)/gm;
  for (const m of text.matchAll(re)) names.add(normName(m[1] as string));
  return names;
}

export async function loadManifests(
  fs: DetectorFs,
  paths: readonly string[],
): Promise<Manifests> {
  const out: Manifests = { packageJsons: [], pyManifests: [], unparsable: [] };

  const pkgPaths = paths.filter((p) => baseName(p) === 'package.json').slice(0, MAX_PACKAGE_JSONS);
  for (const p of pkgPaths) {
    const text = await fs.readText(p, MANIFEST_MAX_BYTES);
    let data: Record<string, unknown> | null = null;
    if (text !== null) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) data = parsed;
      } catch {
        data = null;
      }
    }
    if (data === null) out.unparsable.push(p);
    const deps = new Set<string>();
    if (data) {
      for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
        const section = data[key];
        if (isRecord(section)) for (const name of Object.keys(section)) deps.add(name);
      }
    }
    out.packageJsons.push({ path: p, dir: dirName(p), data, deps });
  }

  const pyPaths = paths
    .filter((p) => {
      const b = baseName(p);
      return /^requirements.*\.txt$/i.test(b) || b === 'pyproject.toml' || b === 'Pipfile';
    })
    .slice(0, MAX_PY_MANIFESTS);
  for (const p of pyPaths) {
    const text = await fs.readText(p, MANIFEST_MAX_BYTES);
    if (text === null) continue;
    const b = baseName(p);
    const kind = b === 'pyproject.toml' ? 'pyproject' : b === 'Pipfile' ? 'pipfile' : 'requirements';
    out.pyManifests.push({
      path: p,
      dir: dirName(p),
      kind,
      text,
      names: kind === 'requirements' ? parseRequirements(text) : parseTomlish(text),
    });
  }
  return out;
}
