import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTreeSitterSymbolParser } from './symbols.js';

// Loads the REAL web-tree-sitter and the pinned tree-sitter-wasms grammars (no network, no fake tree).
const require = createRequire(import.meta.url);
let wasmDir: string | null = null;
try {
  wasmDir = join(dirname(require.resolve('tree-sitter-wasms/package.json')), 'out');
} catch {
  wasmDir = null;
}

describe.skipIf(wasmDir === null)('real web-tree-sitter + wasm grammars', () => {
  const parser = createTreeSitterSymbolParser({ wasmDir: wasmDir! });

  it('finds the enclosing function in JavaScript', async () => {
    const source = 'import x from "y";\n\nfunction a() {\n  const q = db.query("x" + id);\n  return q;\n}\n';
    const r = await parser.enclosing({ source, language: 'javascript', startLine: 4, endLine: 4 });
    expect(r).not.toBeNull();
    expect(r!.startLine).toBe(3);
    expect(r!.endLine).toBe(6);
    expect(r!.hasError).toBe(false);
    expect(r!.imports).toEqual({ startLine: 1, endLine: 1 });
  });

  it('works for TypeScript, TSX and Python', async () => {
    const ts = await parser.enclosing({ source: 'export const f = (a: number): number => {\n  return a + 1;\n};\n', language: 'typescript', startLine: 2, endLine: 2 });
    expect(ts).not.toBeNull();
    const tsx = await parser.enclosing({ source: 'export function C() {\n  return <div>{x}</div>;\n}\n', language: 'tsx', startLine: 2, endLine: 2 });
    expect(tsx).not.toBeNull();
    const py = await parser.enclosing({ source: 'import os\n\ndef a():\n    return os.getcwd()\n', language: 'python', startLine: 4, endLine: 4 });
    expect(py).not.toBeNull();
    expect(py!.startLine).toBe(3);
  });

  it('reports syntax errors as hasError and never throws', async () => {
    const r = await parser.enclosing({ source: 'function a( {\n  return 1;\n}\n', language: 'javascript', startLine: 2, endLine: 2 });
    if (r) expect(r.hasError).toBe(true);
  });
});
