import { describe, expect, it, vi } from 'vitest';
import { createTreeSitterSymbolParser, findEnclosing, languageForPath, type TsNodeLike } from './symbols.js';

// WRITTEN, NOT RUN. Uses a hand-made fake tree, so no web-tree-sitter or .wasm file is needed.

function node(type: string, startRow: number, endRow: number, children: TsNodeLike[] = [], hasError = false): TsNodeLike {
  const n: TsNodeLike = {
    type,
    startPosition: { row: startRow, column: 0 },
    endPosition: { row: endRow, column: 0 },
    parent: null,
    namedChildren: children,
    hasError,
    descendantForPosition(p) {
      // Deepest node whose row range contains the position.
      const inner = n.namedChildren.map((c) => c.descendantForPosition(p)).find((x) => x !== null);
      if (inner) return inner;
      return p.row >= n.startPosition.row && p.row <= n.endPosition.row ? n : null;
    },
  };
  children.forEach((c) => (c.parent = n));
  return n;
}

const lines = Array.from({ length: 40 }, (_, i) => `  line ${i + 1}`);

describe('languageForPath', () => {
  it.each([
    ['a.ts', 'typescript'], ['a.tsx', 'tsx'], ['a.js', 'javascript'], ['a.mjs', 'javascript'],
    ['a.jsx', 'javascript'], ['a.py', 'python'], ['A.PY', 'python'],
  ])('%s -> %s', (p, l) => expect(languageForPath(p)).toBe(l));
  it('returns null for others', () => {
    expect(languageForPath('a.rb')).toBeNull();
    expect(languageForPath('Dockerfile')).toBeNull();
  });
});

describe('findEnclosing', () => {
  it('returns the innermost covering function and the import range', () => {
    const stmt = node('expression_statement', 10, 10);
    const fn = node('function_declaration', 5, 20, [node('statement_block', 5, 20, [stmt])]);
    const root = node('program', 0, 30, [node('import_statement', 0, 0), node('import_statement', 1, 1), fn]);
    const r = findEnclosing(root, 'typescript', lines, 11, 11)!;
    expect(r).toMatchObject({ startLine: 6, endLine: 21, kind: 'function_declaration', imports: { startLine: 1, endLine: 2 }, hasError: false });
  });

  it('extends over export / const wrappers of an arrow function', () => {
    const arrow = node('arrow_function', 3, 9, [node('statement_block', 3, 9, [node('expression_statement', 5, 5)])]);
    const exp = node('export_statement', 3, 9, [node('lexical_declaration', 3, 9, [node('variable_declarator', 3, 9, [arrow])])]);
    const root = node('program', 0, 12, [exp]);
    const r = findEnclosing(root, 'typescript', lines, 6, 6)!;
    expect(r.kind).toBe('export_statement');
    expect([r.startLine, r.endLine]).toEqual([4, 10]);
  });

  it('falls back to the class when no function covers the lines', () => {
    const cls = node('class_declaration', 2, 15, [node('public_field_definition', 6, 6)]);
    const root = node('program', 0, 20, [cls]);
    expect(findEnclosing(root, 'typescript', lines, 7, 7)!.kind).toBe('class_declaration');
  });

  it('returns null at top level and when the finding spans past the function', () => {
    const fn = node('function_declaration', 5, 10, [node('statement_block', 5, 10)]);
    const root = node('program', 0, 30, [fn]);
    expect(findEnclosing(root, 'typescript', lines, 25, 25)).toBeNull();
    expect(findEnclosing(root, 'typescript', lines, 8, 14)).toBeNull();
  });

  it('flags syntax errors so the caller reports ast_partial', () => {
    const fn = node('function_definition', 1, 8, [node('block', 1, 8)], true);
    const root = node('module', 0, 9, [fn]);
    expect(findEnclosing(root, 'python', lines, 4, 4)!.hasError).toBe(true);
  });

  it('supports hasError as a method (older web-tree-sitter)', () => {
    const fn = node('function_definition', 1, 8, [node('block', 1, 8)]);
    (fn as { hasError: unknown }).hasError = () => true;
    expect(findEnclosing(node('module', 0, 9, [fn]), 'python', lines, 4, 4)!.hasError).toBe(true);
  });
});

describe('createTreeSitterSymbolParser (graceful failure)', () => {
  const args = { source: 'const a = 1;\n', language: 'typescript' as const, startLine: 1, endLine: 1 };

  it('returns null when web-tree-sitter cannot be imported', async () => {
    const p = createTreeSitterSymbolParser({ wasmDir: '/w', importModule: async () => { throw new Error('Cannot find module'); } });
    expect(await p.enclosing(args)).toBeNull();
  });

  it('returns null when the module has no usable API', async () => {
    const p = createTreeSitterSymbolParser({ wasmDir: '/w', importModule: async () => ({}) });
    expect(await p.enclosing(args)).toBeNull();
  });

  it('remembers a missing grammar instead of retrying on every call', async () => {
    const load = vi.fn(async () => { throw new Error('ENOENT grammar'); });
    class FakeParser { static init = vi.fn(async () => undefined); static Language = { load }; setLanguage() {} parse() { return null; } }
    const p = createTreeSitterSymbolParser({ wasmDir: '/w', importModule: async () => ({ Parser: FakeParser }) });
    expect(await p.enclosing(args)).toBeNull();
    expect(await p.enclosing(args)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    expect(FakeParser.init).toHaveBeenCalledTimes(1);
  });

  it('works end to end with a fake module (0.25-style named exports) and frees the tree', async () => {
    const fn = node('function_declaration', 0, 3, [node('statement_block', 0, 3)]);
    const root = node('program', 0, 4, [fn]);
    const del = vi.fn();
    const load = vi.fn(async (_p: string) => ({ lang: true }));
    class FakeParser { setLanguage = vi.fn(); parse = () => ({ rootNode: root, delete: del }); static init = async () => undefined; }
    const p = createTreeSitterSymbolParser({
      wasmDir: '/w/', importModule: async () => ({ Parser: FakeParser, Language: { load } }),
    });
    const r = await p.enclosing({ source: 'a\nb\nc\nd\ne\n', language: 'typescript', startLine: 2, endLine: 2 });
    expect(r).toMatchObject({ startLine: 1, endLine: 4, kind: 'function_declaration' });
    expect(load).toHaveBeenCalledWith('/w/tree-sitter-typescript.wasm');
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('returns null (not a throw) when parsing throws', async () => {
    class FakeParser { setLanguage() {} parse(): never { throw new Error('parse blew up'); } static init = async () => undefined; }
    const p = createTreeSitterSymbolParser({
      wasmDir: '/w', importModule: async () => ({ Parser: FakeParser, Language: { load: async () => ({}) } }),
    });
    expect(await p.enclosing(args)).toBeNull();
  });
});
