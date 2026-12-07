import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARCH_MAX_EDGES, ARCH_MAX_NODES, FOLDER_DEPTH, parseArchitecture } from './architecture-parse.js';

const rawText = readFileSync(fileURLToPath(new URL('../quality/samples/architecture.json', import.meta.url)), 'utf8');
const sample = () => JSON.parse(rawText) as Record<string, any>;

/** Minimal document builder for the focused tests. */
function doc(modules: unknown[], importLines: Record<string, unknown> = {}) {
  return { status: { depcruise: 'ok' }, cruise: { modules }, importLines };
}
const local = (resolved: string, module = './x') => ({ resolved, module, dependencyTypes: ['local'] });

describe('parseArchitecture: sample', () => {
  const r = parseArchitecture(rawText);

  it('is assessed', () => {
    expect(r.assessed).toBe(true);
  });

  it('folders: one node per folder with file counts, root labelled (root)', () => {
    const byId = Object.fromEntries(r.folders.nodes.map((n) => [n.id, n]));
    expect(byId['.']).toMatchObject({ label: '(root)', kind: 'folder', fileCount: 1 });
    expect(byId['src/util']!.fileCount).toBe(2);
    expect(byId['src']!.fileCount).toBe(1); // src/orphan.ts
    expect(r.folders.diagram).toBe('folders');
  });

  it('folders: confirmed edges carry the import file and line and skip same-folder imports', () => {
    const e = r.folders.edges.find((x) => x.from === 'src/routes' && x.to === 'src/services')!;
    expect(e).toMatchObject({ kind: 'import', evidence: 'confirmed', file: 'src/routes/users.ts', line: 3 });
    expect(r.folders.edges.some((x) => x.from === 'src/util' && x.to === 'src/util')).toBe(false);
    expect(r.folders.edges.filter((x) => x.evidence === 'confirmed')).toHaveLength(3);
  });

  it('folders: no inferred edge where a real import already links the layers', () => {
    expect(r.folders.edges.some((x) => x.kind === 'inferred')).toBe(false);
  });

  it('modules: one node per file, one confirmed edge per imported file, with lines', () => {
    expect(r.modules.nodes).toHaveLength(7);
    expect(r.modules.edges).toHaveLength(5);
    expect(r.modules.edges.find((x) => x.from === 'src/util/b.ts')).toMatchObject({ to: 'src/util/a.ts', line: 2, evidence: 'confirmed' });
    expect(r.modules.nodes.find((n) => n.id === 'src/db/client.ts')).toMatchObject({ label: 'client.ts', kind: 'module', fileCount: 1 });
  });

  it('system: top-level folders plus npm packages; built-ins and unresolved imports are not drawn', () => {
    const ids = r.system.nodes.map((n) => n.id).sort();
    expect(ids).toEqual(['.', 'ext:express', 'ext:zod', 'src']);
    expect(r.system.nodes.find((n) => n.id === 'ext:zod')).toMatchObject({ kind: 'external', fileCount: 0 });
    expect(r.system.edges.find((e) => e.to === 'ext:express')).toMatchObject({
      from: 'src', kind: 'external', evidence: 'confirmed', file: 'src/routes/users.ts', line: 1,
    });
    expect(r.system.edges).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain('node:fs');
    expect(JSON.stringify(r)).not.toContain('missing');
  });

  it('is deterministic', () => {
    expect(parseArchitecture(rawText)).toEqual(r);
  });

  it('every edge end exists as a node in every diagram', () => {
    for (const g of [r.folders, r.modules, r.system]) {
      const ids = new Set(g.nodes.map((n) => n.id));
      for (const e of g.edges) {
        expect(ids.has(e.from)).toBe(true);
        expect(ids.has(e.to)).toBe(true);
      }
    }
  });
});

describe('parseArchitecture: evidence', () => {
  it('keeps a resolved edge as confirmed with line null when the line is unknown', () => {
    const d = doc([{ source: 'a.ts', dependencies: [local('b.ts')] }, { source: 'b.ts', dependencies: [] }]);
    const r = parseArchitecture(d);
    expect(r.modules.edges).toEqual([
      { from: 'a.ts', to: 'b.ts', kind: 'import', evidence: 'confirmed', file: 'a.ts', line: null, note: null },
    ]);
  });

  it('adds dashed inferred edges only between sibling layer folders with no real import, and labels them', () => {
    const d = doc([
      { source: 'src/controllers/a.ts', dependencies: [] },
      { source: 'src/services/b.ts', dependencies: [] },
      { source: 'src/repositories/c.ts', dependencies: [] },
      { source: 'other/services/d.ts', dependencies: [] },
    ]);
    const r = parseArchitecture(d);
    const inferred = r.folders.edges.filter((e) => e.kind === 'inferred');
    expect(inferred.map((e) => `${e.from}>${e.to}`).sort()).toEqual([
      'src/controllers>src/services',
      'src/services>src/repositories',
    ]);
    for (const e of inferred) {
      expect(e.evidence).toBe('inferred');
      expect(e.file).toBeNull();
      expect(e.line).toBeNull();
      expect(e.note).toContain('folder names only');
    }
    // Only the folders diagram ever contains inferred edges.
    expect(r.modules.edges.some((e) => e.evidence === 'inferred')).toBe(false);
    expect(r.system.edges.some((e) => e.evidence === 'inferred')).toBe(false);
  });

  it('can switch the inferred edges off', () => {
    const d = doc([
      { source: 'src/controllers/a.ts', dependencies: [] },
      { source: 'src/services/b.ts', dependencies: [] },
    ]);
    expect(parseArchitecture(d, { inferLayers: false }).folders.edges).toEqual([]);
  });

  it('aggregates repeated folder imports into one edge with a count', () => {
    const d = doc([
      { source: 'a/x.ts', dependencies: [local('b/p.ts'), local('b/q.ts')] },
      { source: 'b/p.ts', dependencies: [] },
      { source: 'b/q.ts', dependencies: [] },
    ]);
    const e = parseArchitecture(d).folders.edges;
    expect(e).toHaveLength(1);
    expect(e[0]!.note).toBe('2 imports');
  });

  it('folds folders deeper than FOLDER_DEPTH into their ancestor', () => {
    const deep = Array.from({ length: FOLDER_DEPTH + 2 }, (_, i) => `d${i}`).join('/');
    const r = parseArchitecture(doc([{ source: `${deep}/f.ts`, dependencies: [] }]));
    expect(r.folders.nodes.map((n) => n.id)).toEqual([deep.split('/').slice(0, FOLDER_DEPTH).join('/')]);
  });

  it('treats aliased local imports as local and npm-dev / npm-peer as external', () => {
    const d = doc([
      {
        source: 'a.ts',
        dependencies: [
          { resolved: 'lib/b.ts', module: '@/lib/b', dependencyTypes: ['aliased', 'aliased-tsconfig-paths'] },
          { resolved: 'node_modules/vitest/index.js', module: 'vitest/config', dependencyTypes: ['npm-dev'] },
          { resolved: 'node_modules/@scope/pkg/i.js', module: '@scope/pkg/sub', dependencyTypes: ['npm'] },
        ],
      },
      { source: 'lib/b.ts', dependencies: [] },
    ]);
    const r = parseArchitecture(d);
    expect(r.modules.edges).toHaveLength(1);
    expect(r.system.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['ext:vitest', 'ext:@scope/pkg']));
  });
});

describe('parseArchitecture: hostile and broken input', () => {
  it.each([
    ['', 'empty'], ['nope', 'bad json'], ['[]', 'array'], ['null', 'null'], ['{}', 'empty object'], ['{"status":{"depcruise":"ok"}}', 'no modules'],
  ])('returns not assessed with empty graphs for %s (%s)', (raw) => {
    const r = parseArchitecture(raw);
    expect(r.assessed).toBe(false);
    for (const g of [r.folders, r.modules, r.system]) {
      expect(g.nodes).toEqual([]);
      expect(g.edges).toEqual([]);
    }
  });

  it('is not assessed when dependency-cruiser failed, even if modules are present', () => {
    const d = sample();
    d.status.depcruise = 'failed';
    expect(parseArchitecture(d).assessed).toBe(false);
  });

  it('drops paths with .., absolute leftovers, control characters, node_modules and the reserved ext: prefix', () => {
    const d = doc([
      { source: '../outside.ts', dependencies: [] },
      { source: '/etc/passwd', dependencies: [] },
      { source: 'bad\nname.ts', dependencies: [] },
      { source: 'node_modules/x/i.js', dependencies: [] },
      { source: 'ext:zod/a.ts', dependencies: [] },
      { source: 'ok.ts', dependencies: [local('../escape.ts'), local('missing-file.ts')] },
    ]);
    const r = parseArchitecture(d);
    expect(r.modules.nodes.map((n) => n.id)).toEqual(['ok.ts']);
    expect(r.modules.edges).toEqual([]);
  });

  it('ignores malformed modules and dependencies', () => {
    const d = doc([null, 5, { source: 7 }, { source: 'a.ts', dependencies: [null, 'x', { resolved: 5 }, local('a.ts')] }]);
    const r = parseArchitecture(d);
    expect(r.modules.nodes.map((n) => n.id)).toEqual(['a.ts']);
    expect(r.modules.edges).toEqual([]); // self import is not an edge
  });

  it('keeps hostile text inside ids and labels as plain strings and caps label length', () => {
    const name = 'x"];\nclick a href "javascript:alert(1)"'.replace(/\n/g, '');
    const long = 'a'.repeat(300);
    const r = parseArchitecture(doc([{ source: `src/${name}.ts`, dependencies: [] }, { source: `src/${long}.ts`, dependencies: [] }]));
    expect(r.modules.nodes.find((n) => n.id === `src/${name}.ts`)!.label).toBe(`${name}.ts`);
    expect(r.modules.nodes.every((n) => n.label.length <= 80)).toBe(true);
  });

  it('survives a hostile import specifier such as __proto__ in the line table', () => {
    const lines = JSON.parse('{"a.ts": {"__proto__": 3, "./b": 4}}');
    const d = doc([{ source: 'a.ts', dependencies: [local('b.ts', '__proto__')] }, { source: 'b.ts', dependencies: [] }], lines);
    expect(() => parseArchitecture(d)).not.toThrow();
  });

  it('caps nodes and edges and flags truncation', () => {
    const n = ARCH_MAX_NODES + 50;
    const modules = Array.from({ length: n }, (_, i) => ({
      source: `m${i}.ts`,
      dependencies: i + 1 < n ? [local(`m${i + 1}.ts`)] : [],
    }));
    const r = parseArchitecture(doc(modules));
    expect(r.modules.nodes).toHaveLength(ARCH_MAX_NODES);
    expect(r.modules.edges.length).toBeLessThanOrEqual(ARCH_MAX_EDGES);
    expect(r.modules.truncated).toBe(true);
    const ids = new Set(r.modules.nodes.map((x) => x.id));
    expect(r.modules.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
  });

  it('passes the document truncated flag through to every diagram', () => {
    const d = sample();
    d.truncated = true;
    const r = parseArchitecture(d);
    expect([r.folders.truncated, r.modules.truncated, r.system.truncated]).toEqual([true, true, true]);
  });
});
