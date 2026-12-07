import { baseName, evidenceList, type Confidence } from '../types.js';

/** Supported languages by extension. TypeScript and JavaScript are counted separately. */
const SUPPORTED_EXT: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
};

export function extensionOf(path: string): string {
  const b = baseName(path);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i).toLowerCase();
}

export function detectLanguages(paths: readonly string[]): {
  name: string;
  fileCount: number;
  confidence: Confidence;
  evidence: string[];
}[] {
  const byLang = new Map<string, string[]>();
  for (const p of paths) {
    // Type declaration files carry no source logic of their own.
    if (/\.d\.[cm]?ts$/i.test(p)) continue;
    const lang = SUPPORTED_EXT[extensionOf(p)];
    if (!lang) continue;
    let list = byLang.get(lang);
    if (!list) byLang.set(lang, (list = []));
    list.push(p);
  }
  return [...byLang.entries()]
    .map(([name, files]) => ({
      name,
      fileCount: files.length,
      // Confidence reflects how much source we actually saw, not framework knowledge.
      confidence: (files.length >= 5 ? 'high' : files.length >= 2 ? 'medium' : 'low') as Confidence,
      evidence: evidenceList(files),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
