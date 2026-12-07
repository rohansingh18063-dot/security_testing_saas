#!/usr/bin/env node
// Check a combined results JSON (from combine-cli) against floors.json.
// usage: check-floors-cli --results <combined.json> [--floors floors.json] [--strict-missing]
// Exit 0 all measured rows at or above floor, 1 a measured row is below its floor, 2 usage/input.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFloors, parseFloors } from './floors.js';
import type { CombinedResults } from './combine.js';

function run(argv: string[]): number {
  let results: string | undefined, floors = join(dirname(fileURLToPath(import.meta.url)), '..', 'floors.json'), strict = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--results') results = argv[++i];
    else if (a === '--floors') floors = argv[++i] ?? floors;
    else if (a === '--strict-missing') strict = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!results) throw new Error('usage: check-floors-cli --results <combined.json> [--floors floors.json] [--strict-missing]');
  const c = JSON.parse(readFileSync(results, 'utf8')) as CombinedResults;
  const r = checkFloors(c.rows, parseFloors(JSON.parse(readFileSync(floors, 'utf8'))), { strictMissing: strict });
  for (const k of r.checks) console.log(`${k.status.padEnd(12)} module ${k.moduleId} ${k.scope} ${k.metric}: floor ${k.floor ?? 'none'}, measured ${k.measured === null ? 'not measured' : k.measured.toFixed(3)}${k.n === null ? '' : ` (N=${k.n})`}`);
  for (const f of r.failures) console.error(`FLOOR FAILED: ${f}`);
  return r.passed ? 0 : 1;
}
try { process.exitCode = run(process.argv.slice(2)); }
catch (e) { console.error((e as Error).message); process.exitCode = 2; }
