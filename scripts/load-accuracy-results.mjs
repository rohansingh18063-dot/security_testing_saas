#!/usr/bin/env node
// Loads docs/accuracy/generated/accuracy-all.json (written by scripts/accuracy-all.*) into the accuracy_runs table
// (migration 0038) through the internal write path only. Nothing is invented: a metric the harness could not compute
// is stored as NULL, the git sha is stored as 'unknown' unless it is given or the working tree is clean, and the corpus
// version is NULL unless given. Loading the same file twice inserts nothing the second time.
//
// Usage:
//   node scripts/load-accuracy-results.mjs [--file PATH] [--git-sha SHA] [--corpus-version V] [--dry-run]
//        [--db]                          call accuracy_record_run() with DATABASE_URL (default when DATABASE_URL is set)
//        [--api URL --token-env NAME]    POST URL/v1/staff/accuracy/runs with the staff token read from env NAME
// Exit codes: 0 loaded (or dry run), 1 bad input or write failed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = join(ROOT, 'docs', 'accuracy', 'generated', 'accuracy-all.json');

const interval = (iv) => (iv && typeof iv.value === 'number' ? { v: iv.value, lo: iv.lo, hi: iv.hi } : { v: null, lo: null, hi: null });

/** Pure: accuracy-all.json -> array of rows for accuracy_record_run (camelCase, see packages/shared accuracy.ts). */
export function buildRows(doc, { gitSha = 'unknown', corpusVersion = null } = {}) {
  if (!doc || typeof doc.generatedAt !== 'string' || !Array.isArray(doc.rows) || !Array.isArray(doc.modules)) {
    throw new Error('not an accuracy-all.json file (expected generatedAt, modules[], rows[])');
  }
  const runAt = new Date(doc.generatedAt);
  if (Number.isNaN(runAt.getTime())) throw new Error('generatedAt is not a date');
  const modules = new Map(doc.modules.map((m) => [m.moduleId, m]));
  const out = [];
  for (const r of doc.rows) {
    const mod = modules.get(r.moduleId);
    if (mod && mod.failure) continue; // a module whose script failed is not measured: store nothing for it
    const p = interval(r.precision);
    const c = interval(r.recall);
    out.push({
      runAt: runAt.toISOString(),
      gitSha,
      toolVersions: mod && Array.isArray(mod.scannerVersions) ? mod.scannerVersions.map(String) : [],
      moduleId: String(r.moduleId),
      split: r.split,
      language: r.language,
      nPositive: r.tp + r.fn,
      nNegative: null, // the harness does not report a negative count per row
      tp: r.tp,
      fp: r.fp,
      fn: r.fn,
      precision: p.v,
      precisionCiLow: p.lo,
      precisionCiHigh: p.hi,
      recall: c.v,
      recallCiLow: c.lo,
      recallCiHigh: c.hi,
      corpusVersion,
    });
  }
  if (out.length === 0) throw new Error('no measured rows in the file; nothing to load');
  return out;
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function resolveGitSha(argv) {
  const given = arg(argv, '--git-sha') ?? process.env.GITHUB_SHA;
  if (given) return given.toLowerCase();
  try {
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim() !== '';
    if (dirty) return 'unknown'; // numbers may come from uncommitted changes: do not attach a commit to them
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function main(argv) {
  const file = arg(argv, '--file') ?? DEFAULT_FILE;
  const rows = buildRows(JSON.parse(readFileSync(file, 'utf8')), {
    gitSha: resolveGitSha(argv),
    corpusVersion: arg(argv, '--corpus-version') ?? process.env.ACCURACY_CORPUS_VERSION ?? null,
  });
  if (argv.includes('--dry-run')) {
    console.log(JSON.stringify({ rows }, null, 2));
    return;
  }
  const api = arg(argv, '--api');
  if (api) {
    const tokenEnv = arg(argv, '--token-env') ?? 'STAFF_TOKEN';
    const token = process.env[tokenEnv];
    if (!token) throw new Error(`env ${tokenEnv} (staff token) is not set`);
    const res = await fetch(`${api.replace(/\/+$/, '')}/v1/staff/accuracy/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-staff-token': token },
      body: JSON.stringify({ rows }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`API answered ${res.status}: ${text.slice(0, 300)}`);
    console.log(`loaded via API: ${text}`);
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('give --api URL, or set DATABASE_URL (runtime role) for the direct database path');
  // pg lives in apps/api's node_modules, not at the repo root.
  const { Client } = createRequire(pathToFileURL(join(ROOT, 'apps', 'api', 'package.json')))('pg');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const res = await client.query('SELECT accuracy_record_run($1::text, $2::jsonb) AS n', [`loader:${process.env.USER ?? process.env.USERNAME ?? 'cli'}`.replace(/[^A-Za-z0-9_.@:-]/g, '_').slice(0, 64), JSON.stringify(rows)]);
    console.log(`loaded via database function: ${res.rows[0].n} of ${rows.length} rows inserted (rows already present are skipped)`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`load-accuracy-results: ${e.message}`);
    process.exit(1);
  });
}
