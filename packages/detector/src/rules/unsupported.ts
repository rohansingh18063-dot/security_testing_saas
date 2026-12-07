import { baseName, evidenceList } from '../types.js';
import { extensionOf } from './languages.js';

export const UNSUPPORTED_REASON = 'Language not supported yet';

const EXT: Record<string, string> = {
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.rs': 'rust',
  '.cs': 'csharp',
  '.swift': 'swift',
};

/** Manifest basename -> language. */
const MANIFESTS: [RegExp, string][] = [
  [/^go\.mod$/, 'go'],
  [/^pom\.xml$/, 'java'],
  [/^build\.gradle$/, 'java'],
  [/^build\.gradle\.kts$/, 'kotlin'],
  [/^Gemfile$/, 'ruby'],
  [/^composer\.json$/, 'php'],
  [/^Cargo\.toml$/, 'rust'],
  [/\.(csproj|sln)$/, 'csharp'],
  [/^Package\.swift$/, 'swift'],
];

export function detectUnsupported(
  paths: readonly string[],
): { name: string; reason: string; evidence: string[] }[] {
  const byLang = new Map<string, { manifests: string[]; sources: string[] }>();
  const entry = (lang: string) => {
    let e = byLang.get(lang);
    if (!e) byLang.set(lang, (e = { manifests: [], sources: [] }));
    return e;
  };
  for (const p of paths) {
    const b = baseName(p);
    const lang = EXT[extensionOf(p)];
    if (lang) entry(lang).sources.push(p);
    for (const [re, l] of MANIFESTS) if (re.test(b)) entry(l).manifests.push(p);
  }
  return [...byLang.entries()]
    .map(([name, e]) => ({
      name,
      reason: UNSUPPORTED_REASON,
      // Manifests are the stronger evidence, so they take the first slots.
      evidence: evidenceList([...e.manifests.sort().slice(0, 3), ...e.sources.sort()].slice(0, 5)),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
