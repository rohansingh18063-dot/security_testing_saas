#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { GroundTruth } from '../match.js';
import { diffLocations, parseGitleaks, parseSemgrep, renderDiffReport, type Loc, type TargetDiff } from './compare.js';

const USAGE = 'usage: diff --work <dir with <target>/semgrep.json and <target>/gitleaks.json> --fixtures <fixtures dir> --out <report.md>';

function opt(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

const labelFor = (gt: GroundTruth | undefined, l: Loc): string => {
  if (!gt) return '';
  const near = (line: number | undefined): boolean => line !== undefined && Math.abs(line - l.line) <= 3;
  const ids = [
    ...gt.issues.filter((i) => i.file === l.file && near(i.line)).map((i) => `${i.id} (module ${i.moduleId} ${i.category})`),
    ...gt.lookAlikes.filter((x) => x.file === l.file && near(x.line)).map((x) => `${x.id} (look-alike)`),
  ];
  return ids.join(', ');
};

function main(): number {
  const argv = process.argv.slice(2);
  const work = opt(argv, '--work');
  const fixtures = opt(argv, '--fixtures');
  const out = opt(argv, '--out');
  if (!work || !fixtures || !out) {
    console.error(USAGE);
    return 2;
  }
  const targets: TargetDiff[] = [];
  const failed: string[] = [];
  let semgrepVersion = 'unknown';
  for (const d of readdirSync(work, { withFileTypes: true }).filter((x) => x.isDirectory() && !x.name.startsWith('_')).sort((a, b) => a.name.localeCompare(b.name))) {
    const sg = join(work, d.name, 'semgrep.json');
    const gl = join(work, d.name, 'gitleaks.json');
    if (!existsSync(sg) || !existsSync(gl)) {
      failed.push(d.name);
      continue;
    }
    const sraw = JSON.parse(readFileSync(sg, 'utf8')) as { version?: string };
    if (sraw.version) semgrepVersion = sraw.version;
    const a = parseSemgrep(sraw, /\bCWE-798\b/);
    const b = parseGitleaks(JSON.parse(readFileSync(gl, 'utf8')));
    const gtPath = join(fixtures, d.name, 'ground-truth.json');
    const gt = existsSync(gtPath) ? (JSON.parse(readFileSync(gtPath, 'utf8')) as GroundTruth) : undefined;
    targets.push({ target: d.name, semgrepCount: a.length, gitleaksCount: b.length, diff: diffLocations(a, b), label: (_s, l) => labelFor(gt, l) });
  }
  const md = renderDiffReport({ generatedAt: new Date().toISOString(), semgrepVersion, targets, engineA: 'semgrep, rules with CWE-798 metadata', engineB: 'gitleaks (image default config)', failedTargets: failed });
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, md);
  console.log(`report: ${out}; targets=${targets.length} failed=${failed.length}`);
  return targets.length > 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 2;
}
