// Uses vitest's test() with node:assert for assertions.
// Not executed during the build phase.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NormalizedFinding } from '@audit/shared';
import { containsLikelySecret, FindingsIngestRequestSchema, fingerprintFinding } from '@audit/shared';
import { gitleaksAdapter } from '../../gitleaks/src/adapter.js';
import {
  semgrepAdapter,
  relativizePath,
  mergeSecretFindings,
  toSecretsFinding,
  secretRuleSlug,
  isHardcodedSecretFinding,
} from './adapter.js';

const samplePath = fileURLToPath(new URL('../samples/raw-output.json', import.meta.url));
const raw = readFileSync(samplePath, 'utf8');
const ctx = { targetRoot: '/tmp/audit-123/extracted' };

test('adapter identity', () => {
  assert.equal(semgrepAdapter.name, 'semgrep');
  assert.equal(semgrepAdapter.moduleId, '01');
});

test('parses all three sample results (string and object input)', () => {
  assert.equal(semgrepAdapter.parse(raw, ctx).length, 3);
  assert.equal(semgrepAdapter.parse(JSON.parse(raw), ctx).length, 3);
});

test('maps core fields for the ERROR result', () => {
  const f = semgrepAdapter.parse(raw, ctx)[0]!;
  assert.equal(f.scanner, 'semgrep');
  assert.equal(f.scannerVersion, '1.95.0');
  assert.equal(f.ruleId, 'semgrep.hardcoded-jwt-secret');
  assert.equal(f.moduleId, '06'); // CWE-798 is routed to Secrets
  assert.equal(f.severity, 'high');
  assert.equal(f.confidence, 'likely');
  assert.equal(f.file, 'src/auth.js');
  assert.equal(f.line, 12);
  assert.deepEqual(f.cwe, ['CWE-798']);
});

test('a CWE-798 finding carries only the fixed mask, never the matched line', () => {
  const f = semgrepAdapter.parse(raw, ctx)[0]!;
  assert.deepEqual(f.evidence, { masked: true, snippet: '************' });
});

test('non-798 findings stay in module 01', () => {
  assert.equal(semgrepAdapter.parse(raw, ctx)[1]!.moduleId, '01');
});

test('WARNING -> medium, MEDIUM confidence -> potential, string cwe', () => {
  const f = semgrepAdapter.parse(raw, ctx)[1]!;
  assert.equal(f.severity, 'medium');
  assert.equal(f.confidence, 'potential');
  assert.deepEqual(f.cwe, ['CWE-489']);
  assert.equal(f.file, 'app/main.py');
  assert.equal(f.evidence?.masked, false);
});

test('INFO -> low, missing metadata -> likely confidence and no cwe, no "requires login" snippet', () => {
  const f = semgrepAdapter.parse(raw, ctx)[2]!;
  assert.equal(f.severity, 'low');
  assert.equal(f.confidence, 'likely');
  assert.equal(f.cwe, undefined);
  assert.equal(f.evidence, undefined);
  assert.equal(f.endLine, 5);
});

test('relativizePath handles host root, container root, backslashes and ./ prefixes', () => {
  assert.equal(relativizePath('/tmp/audit-123/extracted/a/b.js', '/tmp/audit-123/extracted'), 'a/b.js');
  assert.equal(relativizePath('/scan/a/b.js', '/somewhere/else'), 'a/b.js');
  assert.equal(relativizePath('C:\\work\\x\\a\\b.js', 'C:\\work\\x'), 'a/b.js');
  assert.equal(relativizePath('./a/b.js', '/x'), 'a/b.js');
});

test('empty or malformed output yields no findings and does not throw', () => {
  assert.deepEqual(semgrepAdapter.parse({}, ctx), []);
  assert.deepEqual(semgrepAdapter.parse({ results: [{ foo: 1 }] }, ctx), []);
});

test('module 03 inventory rules (api-route-*) are not module 01 findings', () => {
  const out = semgrepAdapter.parse(
    { results: [{ check_id: 'rules.api-routes.api-route-express-plain', path: '/tmp/audit-123/extracted/a.js', start: { line: 1 }, end: { line: 1 } }] },
    ctx,
  );
  assert.deepEqual(out, []);
});

// ---- CWE-798 routing and merge with gitleaks ----------------------------------------------------------
const SECRET_LINE = 'const token = jwt.sign(payload, \'' + 'Zk9q'.repeat(8) + '\');'; // synthetic, built at runtime
const sgRaw = (path: string, line: number, endLine = line, id = 'rules.js.hardcoded-jwt-secret', confidence = 'HIGH') => ({
  check_id: id,
  path: `/scan/${path}`,
  start: { line },
  end: { line: endLine },
  extra: { message: 'm ' + SECRET_LINE, severity: 'ERROR', lines: SECRET_LINE, metadata: { cwe: ['CWE-798'], confidence } },
});
const sgFindings = (...r: object[]) => semgrepAdapter.parse({ version: '1.0.0', results: r }, ctx);
const glRec = (file: string, line: number, rule = 'generic-api-key') => ({
  RuleID: rule,
  File: `/scan/${file}`,
  StartLine: line,
  EndLine: line,
  Secret: 'Zk9q'.repeat(8),
  Match: SECRET_LINE,
});
const glFindings = (...r: object[]) => gitleaksAdapter.parse(JSON.stringify(r), ctx);

test('only semgrep: kept, routed to 06 in slug/ingest-safe form', () => {
  const merged = mergeSecretFindings([], sgFindings(sgRaw('src/a.js', 5)));
  assert.equal(merged.length, 1);
  const f = merged[0]!;
  assert.equal(f.moduleId, '06');
  assert.equal(f.scanner, 'semgrep');
  assert.equal(f.ruleId, 'semgrep-hardcoded-jwt-secret');
  assert.equal(f.raw, undefined);
  assert.equal(f.line, 5);
  const req = FindingsIngestRequestSchema.safeParse({ moduleId: '06', scanner: 'semgrep', scannerVersion: '1.0.0', findings: merged });
  assert.equal(req.success, true);
});

test('only gitleaks: passes through unchanged', () => {
  const gl = glFindings(glRec('src/a.js', 9));
  assert.deepEqual(mergeSecretFindings(gl, []), gl);
});

test('both engines on the same line: one finding, gitleaks identity, both ids as sources, higher confidence', () => {
  const gl = glFindings(glRec('src/a.js', 12)); // generic-api-key: potential / medium
  const sg = sgFindings(sgRaw('src/a.js', 12)); // HIGH -> likely / high
  const merged = mergeSecretFindings(gl, sg);
  assert.equal(merged.length, 1);
  const f = merged[0]!;
  assert.equal(f.scanner, 'gitleaks');
  assert.equal(f.ruleId, 'generic-api-key');
  assert.equal(f.confidence, 'likely');
  assert.equal(f.severity, 'high');
  assert.match(f.description!, /gitleaks \(generic-api-key\)/);
  assert.match(f.description!, /semgrep \(semgrep-hardcoded-jwt-secret\)/);
  // fingerprint identity is the pre-existing gitleaks one
  assert.equal(
    fingerprintFinding({ moduleId: f.moduleId, ruleId: f.ruleId, file: f.file }),
    fingerprintFinding({ moduleId: '06', ruleId: 'generic-api-key', file: 'src/a.js' }),
  );
  assert.equal(FindingsIngestRequestSchema.safeParse({ moduleId: '06', scanner: 'gitleaks', scannerVersion: '8', findings: merged }).success, true);
});

test('semgrep multi-line range covering the gitleaks line merges; gitleaks higher confidence is kept', () => {
  const gl = glFindings(glRec('src/a.js', 11, 'aws-access-token')); // likely
  const sg = sgFindings(sgRaw('src/a.js', 10, 12, 'rules.js.x', 'MEDIUM')); // potential
  const merged = mergeSecretFindings(gl, sg);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]!.confidence, 'likely');
});

test('both engines on different lines (or files): two findings, none dropped', () => {
  const gl = glFindings(glRec('src/a.js', 3));
  const merged = mergeSecretFindings(gl, sgFindings(sgRaw('src/a.js', 40), sgRaw('src/b.js', 3)));
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.map((f) => `${f.scanner}:${f.file}:${f.line}`), ['gitleaks:src/a.js:3', 'semgrep:src/a.js:40', 'semgrep:src/b.js:3']);
});

test('masking: no secret, snippet or semgrep message reaches any merged finding', () => {
  const secret = 'Zk9q'.repeat(8);
  const merged = mergeSecretFindings(glFindings(glRec('src/a.js', 12)), sgFindings(sgRaw('src/a.js', 12), sgRaw('src/c.js', 2)));
  const json = JSON.stringify(merged);
  assert.equal(json.includes(secret), false);
  assert.equal(json.includes('jwt.sign'), false);
  assert.equal(json.includes('"raw"'), false);
  for (const f of merged) {
    assert.deepEqual(f.evidence, { masked: true, snippet: '************' });
    assert.equal(containsLikelySecret(f.title), false);
    assert.equal(containsLikelySecret(f.description ?? ''), false);
  }
});

test('helpers: slug is valid, bounded, idempotent; non-798 and module 01 findings are ignored', () => {
  const long = secretRuleSlug('rules.js.' + 'very-long-rule-name-'.repeat(5));
  assert.match(long, /^[a-z0-9][a-z0-9-]{0,39}$/);
  assert.equal(secretRuleSlug(long), long);
  const f = sgFindings(sgRaw('a.js', 1))[0]!;
  assert.equal(toSecretsFinding(toSecretsFinding(f)).ruleId, toSecretsFinding(f).ruleId);
  const non798 = semgrepAdapter.parse(raw, ctx)[1] as NormalizedFinding;
  assert.equal(isHardcodedSecretFinding(non798), false);
  assert.deepEqual(mergeSecretFindings([], [non798]), []);
});
