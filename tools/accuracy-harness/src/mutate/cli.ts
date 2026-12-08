#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { NormalizedFinding } from '@audit/shared';
import type { GroundTruth } from '../match.js';
import { generate, type Manifest, type VariantKind } from './generate.js';
import { renderMutationReport } from './report.js';
import { computeRobustness, detectKind, type DetectionMap } from './robustness.js';

const USAGE = `usage: mutate generate --repo <dir> --out <dir>
       mutate sanitize --raw <semgrep.json> --out <semgrep.nosnippet.json>   (drops the matched-code text; scoring needs only rule, file and line)
       mutate report --mutants <dir> --out <report.md> [--json <file>]   (scan outputs expected at <mutants>/_scan/<kind>/normalized.json)`;

function opt(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(): number {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'generate') {
    const repo = resolve(opt(rest, '--repo') ?? '.');
    const out = resolve(opt(rest, '--out') ?? join(repo, '.cache', 'mutants'));
    if (!out.replace(/\\/g, '/').includes('/.cache/')) throw new Error(`refusing to wipe ${out}: output must be under a .cache directory`);
    const m = generate({ repoRoot: repo, outDir: out });
    const bad = m.files.filter((f) => f.valid === false).length;
    console.log(`cases=${m.cases.length} files=${m.files.length} invalid=${bad} python=${m.python.version ?? 'none'} holdoutBlocksStripped=${m.holdoutBlocksStripped}`);
    return bad > 0 ? 1 : 0;
  }
  if (cmd === 'sanitize') {
    const rawPath = opt(rest, '--raw');
    const outPath = opt(rest, '--out');
    if (!rawPath || !outPath) throw new Error('--raw and --out required');
    const raw = JSON.parse(readFileSync(rawPath, 'utf8')) as { results?: { extra?: { lines?: string } }[] };
    for (const r of raw.results ?? []) if (r.extra && 'lines' in r.extra) r.extra.lines = '';
    writeFileSync(outPath, JSON.stringify(raw));
    return 0;
  }
  if (cmd === 'report') {
    const dir = resolve(opt(rest, '--mutants') ?? '');
    const outMd = opt(rest, '--out');
    if (!opt(rest, '--mutants') || !outMd) throw new Error('--mutants and --out required');
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
    const det: DetectionMap = {};
    const notScanned: string[] = [];
    const versions = new Set<string>();
    const fixtures = [...new Set(manifest.cases.map((c) => c.fixture))];
    for (const kind of manifest.kinds) {
      const nf = join(dir, '_scan', kind, 'normalized.json');
      if (!existsSync(nf)) {
        notScanned.push(kind);
        continue;
      }
      const findings = JSON.parse(readFileSync(nf, 'utf8')) as NormalizedFinding[];
      for (const f of findings) versions.add(`${f.scanner} ${f.scannerVersion}`);
      const gts = fixtures.map((fx) => JSON.parse(readFileSync(join(dir, '_gt', kind, `${fx}.json`), 'utf8')) as GroundTruth);
      det[kind] = detectKind(gts, findings.filter((f) => f.moduleId === '01'));
    }
    const result = computeRobustness(manifest.cases, det, manifest.kinds as VariantKind[]);
    const md = renderMutationReport({ manifest, result, notScanned, scannerVersions: [...versions].sort(), generatedAt: new Date().toISOString() });
    mkdirSync(dirname(resolve(outMd)), { recursive: true });
    writeFileSync(outMd, md);
    const json = opt(rest, '--json');
    if (json) writeFileSync(json, JSON.stringify(result, null, 2) + '\n');
    console.log(`report: ${outMd}; kinds scored=${result.kinds.length} notScanned=${notScanned.length}`);
    return det['identity'] ? 0 : 1;
  }
  console.error(USAGE);
  return 2;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 2;
}
