import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectStack, dirFs, DETECTOR_VERSION, type DetectorFs } from './index.js';

function memFs(files: Record<string, string>): DetectorFs {
  return {
    async listFiles() {
      return Object.entries(files).map(([p, c]) => ({ path: p, size: c.length }));
    },
    async readText(p, maxBytes) {
      const c = files[p];
      return c === undefined ? null : c.slice(0, maxBytes);
    },
  };
}

const pkg = (o: Record<string, unknown>) => JSON.stringify(o);

describe('detectStack (in-memory)', () => {
  it('detects express + javascript with high confidence when an entry file exists', async () => {
    const r = await detectStack(
      memFs({
        'package.json': pkg({ dependencies: { express: '4.0.0' } }),
        'package-lock.json': '{}',
        'app.js': '',
      }),
    );
    expect(r.detectorVersion).toBe(DETECTOR_VERSION);
    expect(r.languages.map((l) => l.name)).toEqual(['javascript']);
    expect(r.frameworks).toEqual([
      { name: 'express', language: 'javascript', confidence: 'high', evidence: ['app.js', 'package.json'] },
    ]);
    expect(r.packageManagers).toEqual([{ name: 'npm', evidence: ['package-lock.json'] }]);
    expect(r.projectType).toBe('api');
  });

  it('reports medium confidence for a dependency without layout', async () => {
    const r = await detectStack(
      memFs({ 'package.json': pkg({ dependencies: { koa: '2.0.0' } }), 'lib/x.js': '' }),
    );
    expect(r.frameworks[0]).toMatchObject({ name: 'koa', confidence: 'medium' });
  });

  it('detects next as typescript when tsconfig exists, high with app/ layout', async () => {
    const r = await detectStack(
      memFs({
        'package.json': pkg({ dependencies: { next: '14.0.0', react: '18.0.0' } }),
        'tsconfig.json': '{}',
        'app/page.tsx': '',
        'lib/db.ts': '',
      }),
    );
    const next = r.frameworks.find((f) => f.name === 'next');
    expect(next).toMatchObject({ language: 'typescript', confidence: 'high' });
    expect(r.languages.map((l) => l.name)).toContain('typescript');
    expect(r.projectType).toBe('web-app');
  });

  it('reports low confidence for layout only', async () => {
    const r = await detectStack(memFs({ 'vite.config.ts': '', 'tsconfig.json': '{}', 'src/main.ts': '' }));
    expect(r.frameworks).toEqual([
      { name: 'vite', language: 'typescript', confidence: 'low', evidence: ['vite.config.ts'] },
    ]);
  });

  it('detects flask from requirements.txt and pip', async () => {
    const r = await detectStack(
      memFs({ 'requirements.txt': 'Flask==3.0.0  # web\nbcrypt==4.0\n', 'app.py': '' }),
    );
    expect(r.frameworks).toEqual([
      { name: 'flask', language: 'python', confidence: 'high', evidence: ['app.py', 'requirements.txt'] },
    ]);
    expect(r.packageManagers[0]?.name).toBe('pip');
  });

  it('detects django from pyproject.toml and fastapi from Pipfile', async () => {
    const a = await detectStack(
      memFs({ 'pyproject.toml': '[project]\ndependencies = [\n  "Django>=4.2",\n]\n', 'manage.py': '' }),
    );
    expect(a.frameworks[0]).toMatchObject({ name: 'django', confidence: 'high' });
    const b = await detectStack(memFs({ Pipfile: '[packages]\nfastapi = "*"\n', 'main.py': '' }));
    expect(b.frameworks[0]).toMatchObject({ name: 'fastapi', confidence: 'high' });
  });

  it('reports unsupported languages with the fixed reason', async () => {
    const r = await detectStack(memFs({ 'go.mod': 'module x', 'main.go': '', 'src/Foo.java': '' }));
    expect(r.unsupported).toEqual([
      { name: 'go', reason: 'Language not supported yet', evidence: ['go.mod', 'main.go'] },
      { name: 'java', reason: 'Language not supported yet', evidence: ['src/Foo.java'] },
    ]);
    expect(r.languages).toEqual([]);
  });

  it('records an explicit unknown note for an unclassifiable package.json', async () => {
    const r = await detectStack(memFs({ 'package.json': pkg({ name: 'x' }), 'index.js': '' }));
    expect(r.frameworks).toEqual([]);
    expect(r.projectType).toBe('unknown');
    expect(r.unknown).toContainEqual({ note: 'package.json found but no recognised framework' });
  });

  it('survives malformed package.json', async () => {
    const r = await detectStack(memFs({ 'package.json': '{ nope', 'a.js': '' }));
    expect(r.unknown.some((u) => u.note.includes('could not be parsed'))).toBe(true);
  });

  it('detects infra: docker, compose, terraform, kubernetes, github actions', async () => {
    const r = await detectStack(
      memFs({
        Dockerfile: 'FROM node',
        'docker-compose.yml': 'services: {}',
        'infra/main.tf': '',
        'k8s/app.yaml': 'apiVersion: apps/v1\nkind: Deployment\n',
        'config/values.yaml': 'replicas: 2\n',
        '.github/workflows/ci.yml': 'on: push',
      }),
    );
    expect(r.infra).toMatchObject({
      docker: true,
      dockerCompose: true,
      terraform: true,
      kubernetes: true,
      githubActions: true,
    });
    expect(r.infra.evidence).not.toContain('config/values.yaml');
    expect(r.infra.evidence.length).toBeLessThanOrEqual(5);
  });

  it('does not flag kubernetes for plain yaml', async () => {
    const r = await detectStack(memFs({ 'a.yaml': 'name: x\n' }));
    expect(r.infra.kubernetes).toBe(false);
  });

  it('detects monorepos via workspaces and pnpm-workspace.yaml', async () => {
    const a = await detectStack(
      memFs({ 'package.json': pkg({ workspaces: ['apps/*', 'packages/*'] }) }),
    );
    expect(a.monorepo).toEqual({ isMonorepo: true, workspaces: ['apps/*', 'packages/*'] });
    const b = await detectStack(
      memFs({ 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - \"libs/*\"\nother: 1\n" }),
    );
    expect(b.monorepo).toEqual({ isMonorepo: true, workspaces: ['apps/*', 'libs/*'] });
  });

  it('classifies cli and library', async () => {
    const cli = await detectStack(memFs({ 'package.json': pkg({ bin: 'x.js' }), 'x.js': '' }));
    expect(cli.projectType).toBe('cli');
    const lib = await detectStack(memFs({ 'package.json': pkg({ main: 'i.js' }), 'i.js': '' }));
    expect(lib.projectType).toBe('library');
  });

  it('handles an empty tree', async () => {
    const r = await detectStack(memFs({}));
    expect(r.projectType).toBe('unknown');
    expect(r.stats).toEqual({ filesScanned: 0, filesSkipped: 0 });
    expect(r.unknown).toEqual([{ note: 'No files to scan' }]);
  });

  it('ignores node_modules and counts them as skipped', async () => {
    const r = await detectStack(
      memFs({ 'a.js': '', 'node_modules/x/index.js': '', 'node_modules/y/package.json': pkg({ dependencies: { express: '1' } }) }),
    );
    expect(r.stats).toEqual({ filesScanned: 1, filesSkipped: 2 });
    expect(r.frameworks).toEqual([]);
  });

  it('caps evidence at 5 and is deterministic regardless of listing order', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 12; i++) files[`src/f${i}.py`] = '';
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    const a = await detectStack(memFs(files));
    const b = await detectStack(memFs(reversed));
    expect(a.languages[0]?.evidence).toHaveLength(5);
    expect(a.languages[0]?.fileCount).toBe(12);
    expect(a).toEqual(b);
  });
});

const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures');

describe('detectStack (fixtures)', () => {
  const cases: [string, string, string, string][] = [
    ['vuln-express-shop', 'javascript', 'express', 'javascript'],
    ['safe-express-shop', 'javascript', 'express', 'javascript'],
    ['vuln-flask-notes', 'python', 'flask', 'python'],
    ['safe-flask-notes', 'python', 'flask', 'python'],
    ['vuln-next-blog', 'typescript', 'next', 'typescript'],
    ['safe-next-blog', 'typescript', 'next', 'typescript'],
  ];
  for (const [name, lang, framework, fwLang] of cases) {
    it(`${name}: ${lang} + ${framework} + Dockerfile`, async () => {
      const r = await detectStack(dirFs(path.join(fixturesDir, name)));
      expect(r.languages.map((l) => l.name)).toContain(lang);
      expect(r.frameworks.some((f) => f.name === framework && f.language === fwLang)).toBe(true);
      expect(r.infra.docker).toBe(true);
      expect(r.stats.filesScanned).toBeGreaterThan(0);
    });
  }
});
