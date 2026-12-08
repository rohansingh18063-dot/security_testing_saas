import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Facts, IntraKind } from './types.js';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'pyfacts.py');

let cached: { available: boolean; version: string | null } | undefined;
const PYTHON = process.env.ACCURACY_PYTHON ?? 'python';

/** Local python availability (python only parses with ast; it never executes the scanned code). */
export function pythonInfo(): { available: boolean; version: string | null } {
  if (cached) return cached;
  const r = spawnSync(PYTHON, ['-I', '-c', 'import sys;print(sys.version.split()[0])'], { encoding: 'utf8' });
  cached = r.status === 0 ? { available: true, version: r.stdout.trim() } : { available: false, version: null };
  return cached;
}

function run(args: string[], text: string): unknown {
  const dir = mkdtempSync(join(tmpdir(), 'acc-mut-'));
  try {
    const f = join(dir, 'src.py');
    writeFileSync(f, text, 'utf8');
    const r = spawnSync(PYTHON, ['-I', SCRIPT, args[0]!, f, ...args.slice(1)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`pyfacts failed: ${(r.stderr || r.stdout).slice(0, 400)}`);
    return JSON.parse(r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function pyFacts(text: string, kind: IntraKind | undefined, sensitiveLines: Set<number>): Facts {
  return run(['facts', kind ?? '-', [...sensitiveLines].join(',') || '-'], text) as Facts;
}

export function checkPy(text: string): string | null {
  const r = run(['check'], text) as { ok: boolean; error?: string };
  return r.ok ? null : (r.error ?? 'syntax error');
}
