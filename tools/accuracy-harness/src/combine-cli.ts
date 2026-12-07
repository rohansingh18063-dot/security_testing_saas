#!/usr/bin/env node
// Combine per-fixture report.json files from several module runs into one results JSON + markdown,
// optionally checking floors.   usage: combine-cli --module <id>=<dir> [--module ...] [--failed <id>=<reason>]
//   [--floors floors.json] [--out-json f] [--out-md f] [--strict-missing]
// <dir> holds <fixture>/report.json (the layout the accuracy-*.sh scripts write). Exit 0 ok, 1 floor failed, 2 usage/input.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { combine, renderCombinedMarkdown, type FixtureReportJson, type ModuleInput } from './combine.js';
import { checkFloors, parseFloors, type FloorResult } from './floors.js';

function run(argv: string[]): number {
  const mods = new Map<string, string>();
  const failed = new Map<string, string>();
  let floorsPath: string | undefined, outJson: string | undefined, outMd: string | undefined, strict = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => { const v = argv[++i]; if (v === undefined) throw new Error(`missing value for ${a}`); return v; };
    const kv = (v: string): [string, string] => { const j = v.indexOf('='); if (j < 1) throw new Error(`${a} expects id=value`); return [v.slice(0, j), v.slice(j + 1)]; };
    if (a === '--module') { const [k, v] = kv(next()); mods.set(k, v); }
    else if (a === '--failed') { const [k, v] = kv(next()); failed.set(k, v); }
    else if (a === '--floors') floorsPath = next();
    else if (a === '--out-json') outJson = next();
    else if (a === '--out-md') outMd = next();
    else if (a === '--strict-missing') strict = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (mods.size === 0 && failed.size === 0) throw new Error('at least one --module or --failed is required');

  const inputs: ModuleInput[] = [];
  for (const id of new Set([...mods.keys(), ...failed.keys()])) {
    const reports: FixtureReportJson[] = [];
    const dir = mods.get(id);
    if (dir && existsSync(dir)) {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, d.name, 'report.json');
        if (d.isDirectory() && existsSync(p)) reports.push(JSON.parse(readFileSync(p, 'utf8')) as FixtureReportJson);
      }
    }
    inputs.push({ moduleId: id, reports, failure: failed.get(id) });
  }

  const probe = combine(inputs, '', null);
  let floors: FloorResult | null = null;
  if (floorsPath) floors = checkFloors(probe.rows, parseFloors(JSON.parse(readFileSync(floorsPath, 'utf8'))), { strictMissing: strict });
  const result = combine(inputs, new Date().toISOString(), floors);

  const write = (p: string, c: string): void => { mkdirSync(dirname(resolve(p)), { recursive: true }); writeFileSync(p, c); };
  if (outJson) write(outJson, JSON.stringify(result, null, 2) + '\n');
  if (outMd) write(outMd, renderCombinedMarkdown(result));
  if (!outMd) console.log(renderCombinedMarkdown(result));
  if (floors && !floors.passed) { for (const f of floors.failures) console.error(`FLOOR FAILED: ${f}`); return 1; }
  return 0;
}

try { process.exitCode = run(process.argv.slice(2)); }
catch (e) { console.error((e as Error).message); process.exitCode = 2; }
