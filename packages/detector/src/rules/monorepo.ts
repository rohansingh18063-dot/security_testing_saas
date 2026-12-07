import type { DetectorFs } from '../types.js';
import type { Manifests } from './manifests.js';

const MAX_BYTES = 128 * 1024;

function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** pnpm-workspace.yaml: list items under the top-level `packages:` key. Line based, no YAML parser. */
function parsePnpmWorkspace(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^packages\s*:/.test(raw)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    if (/^\S/.test(raw) && raw.trim() !== '' && !raw.startsWith('#')) break; // next top-level key
    const m = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(raw);
    if (m) out.push((m[1] as string).trim());
  }
  return out;
}

export async function detectMonorepo(
  fs: DetectorFs,
  paths: readonly string[],
  manifests: Manifests,
): Promise<{ isMonorepo: boolean; workspaces: string[] }> {
  const has = (p: string) => paths.includes(p);
  const workspaces = new Set<string>();
  let isMonorepo = false;

  const rootPkg = manifests.packageJsons.find((p) => p.path === 'package.json');
  const ws = rootPkg?.data?.workspaces;
  if (Array.isArray(ws) || (ws && typeof ws === 'object')) {
    const list = Array.isArray(ws) ? stringArray(ws) : stringArray((ws as { packages?: unknown }).packages);
    list.forEach((w) => workspaces.add(w));
    isMonorepo = true;
  }

  if (has('pnpm-workspace.yaml')) {
    const text = await fs.readText('pnpm-workspace.yaml', MAX_BYTES);
    if (text !== null) parsePnpmWorkspace(text).forEach((w) => workspaces.add(w));
    isMonorepo = true;
  }

  if (has('lerna.json')) {
    const text = await fs.readText('lerna.json', MAX_BYTES);
    let list: string[] = [];
    if (text !== null) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object') list = stringArray((parsed as { packages?: unknown }).packages);
      } catch {
        // malformed lerna.json: still a monorepo marker, no workspaces known
      }
    }
    list.forEach((w) => workspaces.add(w));
    isMonorepo = true;
  }

  // turbo.json alone also exists in single-package repos, so require several package.json files.
  if (!isMonorepo && has('turbo.json') && manifests.packageJsons.length >= 3) isMonorepo = true;

  return { isMonorepo, workspaces: [...workspaces].sort() };
}
