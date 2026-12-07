#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { NormalizedFinding } from '@audit/shared';
import { evaluateGates, DEFAULT_THRESHOLDS } from './gates.js';
import { matchFixture, type GroundTruth } from './match.js';
import { computeMetrics } from './metrics.js';
import { renderReport } from './report.js';
import { buildRows, countRows } from './rows.js';

const USAGE =
  'usage: accuracy --fixture <dir> --findings <normalized-findings.json> [--out report.md] [--json report.json] [--module <id>] [--gate]';

interface Args {
  fixture?: string;
  findings?: string;
  out?: string;
  json?: string;
  module?: string;
  gate: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { gate: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${a}`);
      return v;
    };
    if (a === '--fixture') args.fixture = next();
    else if (a === '--findings') args.findings = next();
    else if (a === '--out') args.out = next();
    else if (a === '--json') args.json = next();
    else if (a === '--module') args.module = next();
    else if (a === '--gate') args.gate = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.fixture || !args.findings) throw new Error('--fixture and --findings are required');
  return args;
}

function writeOut(path: string, content: string): void {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, content);
}

function main(): number {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${(e as Error).message}\n${USAGE}`);
    return 2; // usage errors are never confused with a gate failure (1)
  }

  const groundTruth = JSON.parse(readFileSync(join(args.fixture!, 'ground-truth.json'), 'utf8')) as GroundTruth;
  const findings = JSON.parse(readFileSync(args.findings!, 'utf8')) as NormalizedFinding[];
  if (!Array.isArray(findings)) throw new Error('findings file must contain a JSON array of NormalizedFinding');

  const results = [{ groundTruth, match: matchFixture(groundTruth, findings) }];
  const full = computeMetrics(results);
  // --module restricts to the module the scanner actually ran for, so other modules' issues do not show as misses.
  const metrics = args.module ? { ...full, perModule: full.perModule.filter((m) => m.moduleId === args.module) } : full;
  const counts = countRows(results, args.module);
  const rows = buildRows(counts);
  const gates = evaluateGates(metrics, DEFAULT_THRESHOLDS);
  const versions = [...new Set(findings.map((f) => `${f.scanner} ${f.scannerVersion}`))].sort();

  const markdown = renderReport({
    results,
    metrics,
    gates,
    thresholds: DEFAULT_THRESHOLDS,
    rows,
    meta: { generatedAt: new Date().toISOString(), findingsFile: args.findings, scannerVersions: versions },
  });

  if (args.out) writeOut(args.out, markdown);
  else console.log(markdown);
  if (args.json) writeOut(args.json, JSON.stringify(
      {
        metrics,
        gates,
        thresholds: DEFAULT_THRESHOLDS,
        counts,
        scannerVersions: versions,
        fixture: { name: groundTruth.fixture, kind: groundTruth.kind, language: groundTruth.language, split: groundTruth.split ?? null },
      },
      null,
      2,
    ) + '\n');

  if (args.gate && !gates.passed) {
    for (const r of gates.reasons) console.error(`GATE FAILED: ${r}`);
    return 1;
  }
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 2;
}
