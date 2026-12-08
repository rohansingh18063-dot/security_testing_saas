import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { GroundTruth, GroundTruthIssue } from '../match.js';
import { applyLineOps, emptyOps, splitDoc, touchRange } from './lineedit.js';
import { checkSyntax, getFacts, langOf, mutateText } from './mutate.js';
import { pythonInfo } from './facts-py.js';
import { MUTATION_KINDS, type Lang, type MutationKind } from './types.js';

export type VariantKind = MutationKind | 'identity';

export interface CaseRecord {
  fixture: string;
  id: string;
  category: string;
  file: string;
  language: string;
  origLine: number;
  /** Per variant kind: line in the mutant and whether a mutation edit touched the case's code. */
  variants: Record<string, { line: number; affected: boolean }>;
}

export interface FileRecord {
  fixture: string;
  file: string;
  kind: VariantKind;
  changed: boolean;
  rolledBack: string[];
  /** null = syntax not checked (python missing). */
  valid: boolean | null;
  error?: string;
}

export interface Manifest {
  generatedAt: string;
  kinds: VariantKind[];
  python: { available: boolean; version: string | null };
  cases: CaseRecord[];
  files: FileRecord[];
  /** Dev issues dropped because they share a top-level block with a holdout issue, or could not be mutated. */
  dropped: { fixture: string; id: string; reason: string }[];
  holdoutBlocksStripped: number;
  skippedFiles: { fixture: string; file: string; reason: string }[];
}

const splitOf = (g: GroundTruth, i: GroundTruthIssue): 'dev' | 'holdout' => i.split ?? g.split ?? 'dev';

/** Module-01 confirmed issues with a line, dev or unsplit only. Holdout issues are never selected. */
export function selectDevIssues(g: GroundTruth): GroundTruthIssue[] {
  return g.issues.filter((i) => i.moduleId === '01' && i.confirmed && i.line !== undefined && splitOf(g, i) === 'dev');
}

export function holdoutLinesByFile(g: GroundTruth): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const i of g.issues) {
    if (i.moduleId === '01' && splitOf(g, i) === 'holdout' && i.line !== undefined) (m.get(i.file) ?? m.set(i.file, []).get(i.file)!).push(i.line);
  }
  return m;
}

/** Remove the top-level statements that contain a holdout line (so holdout code never reaches a mutant). */
export function stripHoldout(text: string, lang: Lang, holdout: number[]): { text: string; map: number[]; blocks: number } {
  const n = splitDoc(text).lines.length;
  if (holdout.length === 0) return { text, map: Array.from({ length: n }, (_, i) => i + 1), blocks: 0 };
  const facts = getFacts(text, lang);
  const ops = emptyOps();
  let blocks = 0;
  for (const s of facts.stmts) {
    if (s.depth === 0 && holdout.some((l) => l >= s.startLine && l <= s.endLine)) {
      for (let l = s.startLine; l <= s.endLine; l++) ops.deleted.add(l);
      touchRange(ops, s.startLine, s.endLine);
      blocks++;
    }
  }
  const r = applyLineOps(text, ops);
  return { text: r.text, map: r.map, blocks };
}

export interface GenerateOptions {
  repoRoot: string;
  outDir: string;
  kinds?: VariantKind[];
  fixtures?: string[];
}

export function listVulnFixtures(repoRoot: string): string[] {
  return readdirSync(join(repoRoot, 'fixtures'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('vuln-') && existsSync(join(repoRoot, 'fixtures', d.name, 'ground-truth.json')))
    .map((d) => d.name)
    .sort();
}

export function generate(opts: GenerateOptions): Manifest {
  const kinds: VariantKind[] = opts.kinds ?? ['identity', ...MUTATION_KINDS];
  const py = pythonInfo();
  const manifest: Manifest = { generatedAt: new Date().toISOString(), kinds, python: py, cases: [], files: [], dropped: [], holdoutBlocksStripped: 0, skippedFiles: [] };
  if (existsSync(opts.outDir)) rmSync(opts.outDir, { recursive: true, force: true });
  mkdirSync(opts.outDir, { recursive: true });

  for (const fixture of opts.fixtures ?? listVulnFixtures(opts.repoRoot)) {
    const root = join(opts.repoRoot, 'fixtures', fixture);
    const g = JSON.parse(readFileSync(join(root, 'ground-truth.json'), 'utf8')) as GroundTruth;
    const dev = selectDevIssues(g);
    const holdout = holdoutLinesByFile(g);
    const byFile = new Map<string, GroundTruthIssue[]>();
    for (const i of dev) (byFile.get(i.file) ?? byFile.set(i.file, []).get(i.file)!).push(i);

    const gtByKind = new Map<VariantKind, GroundTruthIssue[]>(kinds.map((k) => [k, []]));
    for (const [file, issues] of byFile) {
      const lang = langOf(file);
      if (!lang) {
        manifest.skippedFiles.push({ fixture, file, reason: 'language not supported' });
        continue;
      }
      if (lang === 'py' && !py.available) {
        manifest.skippedFiles.push({ fixture, file, reason: 'python not available: file not mutated or checked' });
        continue;
      }
      const original = readFileSync(join(root, file), 'utf8');
      const stripped = stripHoldout(original, lang, holdout.get(file) ?? []);
      manifest.holdoutBlocksStripped += stripped.blocks;
      const live = issues.filter((i) => {
        const ok = stripped.map[i.line! - 1] !== 0;
        if (!ok) manifest.dropped.push({ fixture, id: i.id, reason: 'shares a top-level block with a holdout issue' });
        return ok;
      });
      if (live.length === 0) continue;
      const baseLine = (i: GroundTruthIssue): number => stripped.map[i.line! - 1]!;
      const sensitive = new Set(live.filter((i) => i.category.startsWith('hardcoded')).map(baseLine));
      const recs = live.map<CaseRecord>((i) => ({ fixture, id: i.id, category: i.category, file, language: i.language ?? g.language, origLine: i.line!, variants: {} }));

      for (const kind of kinds) {
        const r = mutateText(kind, stripped.text, lang, sensitive);
        const err = checkSyntax(r.text, lang);
        const dest = join(opts.outDir, kind, fixture, file);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, r.text, 'utf8');
        manifest.files.push({ fixture, file, kind, changed: r.changed, rolledBack: r.rolledBack, valid: err === null, ...(err ? { error: err.slice(0, 200) } : {}) });
        live.forEach((i, idx) => {
          const bl = baseLine(i);
          const line = r.map[bl - 1]!;
          recs[idx]!.variants[kind] = { line, affected: r.touched.has(bl) };
          gtByKind.get(kind)!.push({ ...i, line, file, split: 'dev' });
        });
      }
      manifest.cases.push(...recs);
    }
    for (const kind of kinds) {
      const dir = join(opts.outDir, '_gt', kind);
      mkdirSync(dir, { recursive: true });
      const gt: GroundTruth = { fixture, kind: 'vulnerable', language: g.language, split: 'dev', issues: gtByKind.get(kind)!, lookAlikes: [] };
      writeFileSync(join(dir, `${fixture}.json`), JSON.stringify(gt, null, 2) + '\n');
    }
  }
  writeFileSync(join(opts.outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

