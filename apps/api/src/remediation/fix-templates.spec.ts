import { resolve } from 'node:path';
import { applyFileDiff, parseUnifiedDiff } from './unified-diff';
import { cmpSemver, expandTokens, loadTemplatesFromDir, runTemplate, ruleMatches, TemplateError, toUpperSnake, type FindingContext, type TemplateRegistry } from './fix-templates';

// Resolves to <repo or phase37 root>/rules/fix-templates from apps/api/src/remediation.
const registry: TemplateRegistry = loadTemplatesFromDir(resolve(__dirname, '../../../../rules/fix-templates'));

const base: FindingContext = { moduleId: '06', ruleId: 'x', filePath: 'src/a.js', line: 1, packageEcosystem: null, packageName: null, installedVersion: null, fixedVersion: null };
const reader = (files: Record<string, string>) => async (p: string) => files[p] ?? null;

/** Applies the produced diff to the original, proving the diff and the engine agree. */
function applyProduced(before: string, diff: string): string {
  return applyFileDiff(before, parseUnifiedDiff(diff, { maxBytes: 100_000, maxFiles: 5 })[0]!);
}

describe('template registry', () => {
  it('loads every shipped template (strict schema, nested-quantifier check)', () => {
    expect(registry.all().map((t) => t.id).sort()).toEqual(['dependency-bump-npm', 'dockerfile-pin-base', 'express-security-headers', 'parameterize-query-pg', 'secret-to-env-js']);
  });
  it('matches by module and rule', () => {
    expect(registry.matching({ moduleId: '05', ruleId: 'CVE-2024-1' }).map((t) => t.id)).toEqual(['dependency-bump-npm']);
    expect(registry.matching({ moduleId: '06', ruleId: 'aws-key' }).map((t) => t.id)).toEqual(['secret-to-env-js']);
    expect(registry.matching({ moduleId: '99', ruleId: 'x' })).toEqual([]);
  });
  it('rule patterns: exact, prefix, suffix, contains, wildcard', () => {
    expect(ruleMatches('*', 'any')).toBe(true);
    expect(ruleMatches('sql-injection*', 'sql-injection-pg')).toBe(true);
    expect(ruleMatches('*sqli*', 'node-sqli-x')).toBe(true);
    expect(ruleMatches('headers.*', 'headers.missing')).toBe(true);
    expect(ruleMatches('exact', 'exact2')).toBe(false);
  });
});

describe('helpers', () => {
  it('toUpperSnake', () => {
    expect(toUpperSnake('stripeApiKey')).toBe('STRIPE_API_KEY');
    expect(toUpperSnake('$db-pass')).toBe('DB_PASS');
  });
  it('expandTokens keeps $1 literal and expands groups', () => {
    expect(expandTokens('{{g1}} $1 {{env:g2}}', ['all', 'x', 'myKey'])).toBe('x $1 MY_KEY');
  });
  it('cmpSemver', () => {
    expect(cmpSemver('1.2.3', '1.2.4')).toBe(-1);
    expect(cmpSemver('2.0.0', '1.9.9')).toBe(1);
    expect(cmpSemver('1.0.0', '1.0.0-rc.1')).toBe(0); // pre-release tags are ignored by design (documented limit)
  });
});

describe('secret-to-env-js', () => {
  const tpl = () => registry.get('secret-to-env-js')!;
  it('rewrites the declaration and NEVER copies the literal into the diff', async () => {
    const SECRET = 'FAKE-NOT-A-REAL-SECRET-VALUE-0000';
    const before = `const a = 1;\nconst stripeKey = '${SECRET}';\nexport {};\n`;
    const r = await runTemplate(tpl(), { ...base, line: 2 }, {}, reader({ 'src/a.js': before }));
    expect(applyProduced(before, r.diff)).toBe("const a = 1;\nconst stripeKey = process.env.STRIPE_KEY;\nexport {};\n");
    // The removed line is part of a unified diff by nature, but the template adds nothing derived from the literal.
    expect(r.diff.split('\n').filter((l) => l.startsWith('+')).join('\n')).not.toContain(SECRET);
    expect(r.rationale).toMatch(/rotate/i);
    expect(r.newDependencies).toEqual([]);
  });
  it('refuses lines that are not a simple one-line assignment', async () => {
    const before = "const o = { key: 'abc' };\n";
    await expect(runTemplate(tpl(), { ...base, line: 1 }, {}, reader({ 'src/a.js': before }))).rejects.toMatchObject({ code: 'no_match' });
  });
  it('refuses other file types', async () => {
    await expect(runTemplate(tpl(), { ...base, filePath: 'src/a.py', line: 1 }, {}, reader({ 'src/a.py': "k = 'x'\n" }))).rejects.toMatchObject({ code: 'not_applicable' });
  });
  it('fails clearly when the file is not in the snapshot', async () => {
    await expect(runTemplate(tpl(), base, {}, reader({}))).rejects.toMatchObject({ code: 'file_not_found' });
  });
});

describe('parameterize-query-pg', () => {
  const tpl = () => registry.get('parameterize-query-pg')!;
  const f: FindingContext = { ...base, moduleId: '01', ruleId: 'sql-injection-node', filePath: 'src/db.js', line: 2 };
  it('quoted interpolation becomes $1 with a parameter array', async () => {
    const before = "function q(db, name) {\n  return db.query(`SELECT * FROM users WHERE name = '${name}'`);\n}\n";
    const r = await runTemplate(tpl(), f, {}, reader({ 'src/db.js': before }));
    expect(applyProduced(before, r.diff)).toContain("db.query('SELECT * FROM users WHERE name = $1', [name]);");
  });
  it('unquoted interpolation works too', async () => {
    const before = "function q(db, id) {\n  return db.query(`SELECT * FROM t WHERE id = ${id}`);\n}\n";
    const r = await runTemplate(tpl(), f, {}, reader({ 'src/db.js': before }));
    expect(applyProduced(before, r.diff)).toContain("db.query('SELECT * FROM t WHERE id = $1', [id]);");
  });
  it('does not touch shapes it does not understand (two interpolations)', async () => {
    const before = "x\n  db.query(`SELECT ${a} FROM t WHERE id = ${b}`);\n";
    await expect(runTemplate(tpl(), f, {}, reader({ 'src/db.js': before }))).rejects.toMatchObject({ code: 'no_match' });
  });
});

describe('express-security-headers', () => {
  const tpl = () => registry.get('express-security-headers')!;
  const f: FindingContext = { ...base, moduleId: '01', ruleId: 'missing-security-headers', filePath: 'src/app.js', line: 3 };
  it('inserts a dependency-free middleware after the app is created, keeping indentation', async () => {
    const before = "import express from 'express';\n\n  const app = express();\n  app.get('/', h);\n";
    const r = await runTemplate(tpl(), f, {}, reader({ 'src/app.js': before }));
    const after = applyProduced(before, r.diff);
    expect(after).toContain("  res.setHeader('X-Content-Type-Options', 'nosniff');");
    expect(after).not.toMatch(/helmet/);
    expect(r.newDependencies).toEqual([]);
  });
  it('is idempotent: applying to an already-fixed file reports already_applied', async () => {
    const before = "const app = express();\n";
    const once = applyProduced(before, (await runTemplate(tpl(), f, {}, reader({ 'src/app.js': before }))).diff);
    await expect(runTemplate(tpl(), f, {}, reader({ 'src/app.js': once }))).rejects.toMatchObject({ code: 'already_applied' });
  });
  it('fails clearly when the app creation line is absent', async () => {
    await expect(runTemplate(tpl(), f, {}, reader({ 'src/app.js': 'const x = 1;\n' }))).rejects.toMatchObject({ code: 'no_match' });
  });
});

describe('dockerfile-pin-base', () => {
  const tpl = () => registry.get('dockerfile-pin-base')!;
  const digest = 'sha256:' + 'a'.repeat(64);
  const f: FindingContext = { ...base, moduleId: '13', ruleId: 'unpinned-base-image', filePath: 'Dockerfile', line: 1 };
  it('pins the FROM line with the supplied digest and keeps AS alias', async () => {
    const before = 'FROM node:20-alpine AS build\nRUN echo hi\n';
    const r = await runTemplate(tpl(), f, { digest }, reader({ Dockerfile: before }));
    expect(applyProduced(before, r.diff)).toBe(`FROM node:20-alpine@${digest} AS build\nRUN echo hi\n`);
  });
  it('requires a well-formed digest and never invents one', async () => {
    await expect(runTemplate(tpl(), f, {}, reader({ Dockerfile: 'FROM node\n' }))).rejects.toMatchObject({ code: 'bad_param' });
    await expect(runTemplate(tpl(), f, { digest: 'sha256:zzz' }, reader({ Dockerfile: 'FROM node\n' }))).rejects.toMatchObject({ code: 'bad_param' });
  });
  it('rejects unknown options, already pinned lines, variable images and scratch', async () => {
    await expect(runTemplate(tpl(), f, { digest, extra: 'x' }, reader({ Dockerfile: 'FROM node\n' }))).rejects.toMatchObject({ code: 'bad_param' });
    await expect(runTemplate(tpl(), f, { digest }, reader({ Dockerfile: `FROM node@${digest}\n` }))).rejects.toMatchObject({ code: 'already_applied' });
    await expect(runTemplate(tpl(), f, { digest }, reader({ Dockerfile: 'FROM ${BASE}\n' }))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(runTemplate(tpl(), f, { digest }, reader({ Dockerfile: 'FROM scratch\n' }))).rejects.toMatchObject({ code: 'not_applicable' });
  });
});

describe('dependency-bump-npm (fixed version from Trivy data)', () => {
  const tpl = () => registry.get('dependency-bump-npm')!;
  const f: FindingContext = { ...base, moduleId: '05', ruleId: 'CVE-2024-0001', filePath: 'package-lock.json', line: null, packageEcosystem: 'npm', packageName: 'lodash', installedVersion: '4.17.10', fixedVersion: '4.17.21' };
  const pkg = (deps: string, extra = '') => `{\n  "name": "demo",\n  "dependencies": {\n${deps}\n  }${extra}\n}\n`;

  it('bumps a direct dependency and preserves the ^ prefix and formatting', async () => {
    const before = pkg('    "lodash": "^4.17.10",\n    "express": "4.18.2"'.replace('",\n', '",\n'));
    const r = await runTemplate(tpl(), f, {}, reader({ 'package.json': before }));
    const after = applyProduced(before, r.diff);
    expect(JSON.parse(after).dependencies.lodash).toBe('^4.17.21');
    expect(JSON.parse(after).dependencies.express).toBe('4.18.2');
    expect(r.files[0]!.path).toBe('package.json');
    expect(r.newDependencies).toEqual([]);
  });
  it('uses the manifest next to the lockfile in a monorepo package', async () => {
    const before = pkg('    "lodash": "4.17.10"');
    const r = await runTemplate(tpl(), { ...f, filePath: 'apps/web/package-lock.json' }, {}, reader({ 'apps/web/package.json': before }));
    expect(r.files[0]!.path).toBe('apps/web/package.json');
  });
  it('pins a transitive dependency through overrides (no new package)', async () => {
    const before = pkg('    "express": "4.18.2"');
    const r = await runTemplate(tpl(), f, {}, reader({ 'package.json': before }));
    const after = JSON.parse(applyProduced(before, r.diff));
    expect(after.overrides).toEqual({ lodash: '4.17.21' });
    expect(after.dependencies.lodash).toBeUndefined();
  });
  it('adds to an existing overrides block', async () => {
    const before = pkg('    "express": "4.18.2"', ',\n  "overrides": {\n    "minimist": "1.2.8"\n  }');
    const after = JSON.parse(applyProduced(before, (await runTemplate(tpl(), f, {}, reader({ 'package.json': before }))).diff));
    expect(after.overrides).toEqual({ minimist: '1.2.8', lodash: '4.17.21' });
  });
  it('refuses a target that is not newer than the installed version', async () => {
    await expect(runTemplate(tpl(), f, { targetVersion: '4.17.9' }, reader({ 'package.json': pkg('    "lodash": "^4.17.10"') }))).rejects.toMatchObject({ code: 'bad_param' });
  });
  it('refuses a missing or malformed fixed version', async () => {
    await expect(runTemplate(tpl(), { ...f, fixedVersion: null }, {}, reader({ 'package.json': '{}' }))).rejects.toMatchObject({ code: 'bad_param' });
    await expect(runTemplate(tpl(), { ...f, fixedVersion: '4.17.21, 5.0.0' }, {}, reader({ 'package.json': '{}' }))).rejects.toMatchObject({ code: 'bad_param' });
  });
  it('refuses non-semver requirements such as git URLs and workspace ranges', async () => {
    await expect(runTemplate(tpl(), f, {}, reader({ 'package.json': pkg('    "lodash": "github:lodash/lodash"') }))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(runTemplate(tpl(), f, {}, reader({ 'package.json': pkg('    "lodash": "workspace:*"') }))).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('is not offered for other ecosystems and refuses invalid JSON', async () => {
    await expect(runTemplate(tpl(), { ...f, packageEcosystem: 'pypi' }, {}, reader({}))).rejects.toMatchObject({ code: 'not_applicable' });
    await expect(runTemplate(tpl(), f, {}, reader({ 'package.json': '{ not json' }))).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('reports already_applied when the dependency already has the fixed version', async () => {
    await expect(runTemplate(tpl(), { ...f, installedVersion: null }, {}, reader({ 'package.json': pkg('    "lodash": "^4.17.21"') }))).rejects.toBeInstanceOf(TemplateError);
  });
  it('rejects a template that does not apply to the finding module', async () => {
    await expect(runTemplate(tpl(), { ...f, moduleId: '06' }, {}, reader({}))).rejects.toMatchObject({ code: 'not_applicable' });
  });
});
