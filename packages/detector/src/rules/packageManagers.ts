import { baseName, evidenceList } from '../types.js';

/** Lockfile basename -> package manager. */
const LOCKFILES: [RegExp, string][] = [
  [/^package-lock\.json$/, 'npm'],
  [/^pnpm-lock\.yaml$/, 'pnpm'],
  [/^yarn\.lock$/, 'yarn'],
  [/^requirements.*\.txt$/i, 'pip'],
  [/^poetry\.lock$/, 'poetry'],
  [/^Pipfile\.lock$/, 'pipenv'],
  [/^uv\.lock$/, 'uv'],
];

export function detectPackageManagers(paths: readonly string[]): { name: string; evidence: string[] }[] {
  const byName = new Map<string, string[]>();
  for (const p of paths) {
    const b = baseName(p);
    for (const [re, name] of LOCKFILES) {
      if (!re.test(b)) continue;
      let list = byName.get(name);
      if (!list) byName.set(name, (list = []));
      list.push(p);
    }
  }
  return [...byName.entries()]
    .map(([name, files]) => ({ name, evidence: evidenceList(files) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
