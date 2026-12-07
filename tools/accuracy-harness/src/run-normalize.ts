#!/usr/bin/env node
/**
 * Raw scanner output -> normalized findings file, for the accuracy harness.
 *
 * usage: run-normalize --scanner gitleaks --raw <gitleaks.json> --root <fixture dir> --out <normalized.json>
 *
 * Secret safety: gitleaks already ran with --redact=100 and the adapter drops Secret/Match/Line, but this
 * CLI is the last gate before anything is written to disk. Every string field of every finding is checked
 * with containsLikelySecret(); on any hit nothing is written and only COUNTS are printed (never values).
 * `raw` is removed from the output (the harness does not need it).
 *
 * Scanners: any adapter registered in @audit/scanners works. `--scanner trivy` reads the wrapper image's
 * /out/trivy.json (module 05, package-bearing findings). Trivy findings carry no evidence snippet, only
 * advisory text, so the same secret-looking gate applies unchanged (a hit refuses the whole file).
 *
 * `--scanner semgrep` reads the semgrep image's /out/semgrep.json (module 01) through semgrepAdapter. Semgrep
 * findings may carry a code snippet in evidence; the same secret-looking gate applies, and a hit refuses the
 * whole file (nothing written, counts only).
 *
 * NOTE: the harness package.json must list "@audit/scanners": "workspace:*" in dependencies for the
 * import below to resolve (the registry lives in workers/scanners/src/index.ts).
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { containsLikelySecret, type NormalizedFinding, type ScannerAdapter } from '@audit/shared';
import { getAdapter } from '@audit/scanners';

const USAGE =
  'usage: run-normalize --scanner <name> --raw <raw-output.json> --root <scanned dir> --out <normalized.json>';

/** A raw scanner report larger than this is refused instead of being parsed (defensive cap). */
export const MAX_RAW_BYTES = 20 * 1024 * 1024;

export interface NormalizeArgs {
  scanner: string;
  raw: string;
  root: string;
  out: string;
}

export function parseArgs(argv: string[]): NormalizeArgs {
  const v: Partial<NormalizeArgs> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`missing value for ${a}`);
      return x;
    };
    if (a === '--scanner') v.scanner = next();
    else if (a === '--raw') v.raw = next();
    else if (a === '--root') v.root = next();
    else if (a === '--out') v.out = next();
    else throw new Error(`unknown argument ${a}`);
  }
  if (!v.scanner || !v.raw || !v.root || !v.out) throw new Error('--scanner, --raw, --root and --out are required');
  return v as NormalizeArgs;
}

/** Deterministic order so baselines diff cleanly. */
export function sortFindings(findings: NormalizedFinding[]): NormalizedFinding[] {
  return [...findings].sort(
    (a, b) =>
      (a.file ?? '').localeCompare(b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.ruleId.localeCompare(b.ruleId) ||
      // Dependency findings share file (lockfile) and no line: order by package so baselines diff cleanly.
      (a.package?.name ?? '').localeCompare(b.package?.name ?? '') ||
      (a.package?.installedVersion ?? '').localeCompare(b.package?.installedVersion ?? '') ||
      a.title.localeCompare(b.title),
  );
}

/** Counts findings having at least one string (at any depth) that looks like a secret. Never returns values. */
export function countSecretLooking(findings: NormalizedFinding[]): number {
  const hit = (x: unknown): boolean => {
    if (typeof x === 'string') return containsLikelySecret(x);
    if (Array.isArray(x)) return x.some(hit);
    if (x && typeof x === 'object') return Object.values(x as Record<string, unknown>).some(hit);
    return false;
  };
  return findings.filter((f) => hit(f)).length;
}

export type NormalizeResult =
  | { ok: true; findings: NormalizedFinding[] }
  | { ok: false; reason: 'secret_like_content'; offending: number; total: number };

/** Pure core (adapter injectable for tests): parse, check, strip `raw`, sort. */
export function normalizeRaw(rawText: string, root: string, adapter: ScannerAdapter): NormalizeResult {
  const parsed = adapter.parse(rawText, { targetRoot: resolve(root) });
  // `raw` is dropped before anything is written, so it is not scanned: it carries scanner fingerprints
  // (long hex hashes) that look like secrets but never reach a file.
  const stripped = parsed.map((f) => {
    const { raw: _raw, ...rest } = f;
    return rest as NormalizedFinding;
  });
  const offending = countSecretLooking(stripped);
  if (offending > 0) return { ok: false, reason: 'secret_like_content', offending, total: parsed.length };
  // Semgrep taint mode reports one result per source->sink trace, so one sink can appear twice with the
  // same rule and range. They are one finding for scoring.
  const seen = new Set<string>();
  const unique = stripped.filter((f) => {
    const key = [f.scanner, f.ruleId, f.file, f.line, f.endLine, f.package?.name, f.package?.installedVersion, f.title].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ok: true, findings: sortFindings(unique) };
}

/** Reads the raw file with a size cap; returns '' for a missing-content file (adapter treats it as no findings). */
export function readRawCapped(path: string): string {
  const size = statSync(path).size;
  if (size > MAX_RAW_BYTES) throw new Error(`raw file too large (${size} bytes, cap ${MAX_RAW_BYTES})`);
  return readFileSync(path, 'utf8');
}

function main(): number {
  let args: NormalizeArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  const adapter = getAdapter(args.scanner);
  if (!adapter) {
    console.error(`unknown scanner "${args.scanner}"`);
    return 2;
  }

  // Error messages below deliberately avoid echoing file content.
  let result: NormalizeResult;
  try {
    result = normalizeRaw(readRawCapped(args.raw), args.root, adapter);
  } catch (e) {
    // Only the error class name: a JSON parse error message can quote part of the raw file.
    console.error(`normalize failed (${e instanceof Error ? e.name : 'error'})`);
    return 2;
  }
  if (!result.ok) {
    console.error(
      `REFUSED: ${result.offending} of ${result.total} findings contain secret-looking text; nothing written`,
    );
    return 1;
  }
  mkdirSync(dirname(resolve(args.out)), { recursive: true });
  writeFileSync(args.out, JSON.stringify(result.findings, null, 2) + '\n');
  console.error(`normalized ${result.findings.length} findings (${args.scanner}) -> ${args.out}`);
  return 0;
}

// Run only when executed directly, so tests can import the helpers.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main();
}
