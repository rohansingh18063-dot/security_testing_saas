import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { pythonInfo } from './facts-py.js';
import { checkSyntax, mutateText } from './mutate.js';
import { MUTATION_KINDS } from './types.js';

const JS = `'use strict';
const path = require('path');
const cp = require('child_process');
function build(req, extra) {
  const base = 'prefix-value';
  MARKER_1(base);
  const s = 'cmd ' + req.host + ' tail';
  MARKER_2(s);
  const t = \`x \${req.host} y\`;
  MARKER_3(t);
  return path.join(base, s, t);
}
function run(req) {
  MARKER_4(req);
  return build(req, "double");
}
module.exports = { build, run };
`;

const PY = `import os
import base64 as b64
for _n in range(1, 10):
    globals()['MARKER_%d' % _n] = lambda x: None


def build(host, extra=1):
    base = 'prefix-value'
    MARKER_1(base)
    s = 'cmd ' + host + ' tail'
    MARKER_2(s)
    t = f"x {host} y"
    MARKER_3(t)
    return os.path.join(base, s, t)


def run(host):
    MARKER_4(host)
    return build(host)


print(run('h'), build('k'))
`;

const markers = (text: string): Map<number, number> => {
  const m = new Map<number, number>();
  text.split('\n').forEach((l, i) => {
    const r = /MARKER_(\d)\(/.exec(l);
    if (r) m.set(i + 1, Number(r[1]));
  });
  return m;
};

const py = pythonInfo();

describe('line mapping and syntax: JavaScript', () => {
  for (const kind of MUTATION_KINDS) {
    it(`${kind}: parses, rolls nothing back, and every marker line is found at its mapped line`, () => {
      const r = mutateText(kind, JS, 'js');
      expect(r.rolledBack).toEqual([]);
      expect(checkSyntax(r.text, 'js')).toBeNull();
      expect(r.changed).toBe(true);
      const out = r.text.split('\n');
      for (const [line, n] of markers(JS)) expect(out[r.map[line - 1]! - 1]).toContain(`MARKER_${n}(`);
    });
  }

  it('identity changes nothing and maps every line to itself', () => {
    const r = mutateText('identity', JS, 'js');
    expect(r.text).toBe(JS);
    expect(r.map.every((v, i) => v === i + 1)).toBe(true);
  });

  it('semantics are preserved: running the original and each mutant gives the same output', () => {
    const run = (code: string): string => {
      const m = { exports: {} as { run(r: unknown): unknown; build(r: unknown, e: unknown): unknown } };
      const ctx: Record<string, unknown> = { module: m, require: (n: string) => (n === 'path' ? { join: (...a: string[]) => a.join('/') } : {}), Buffer };
      for (let i = 1; i < 10; i++) ctx[`MARKER_${i}`] = () => undefined;
      vm.runInNewContext(code, ctx);
      return JSON.stringify([m.exports.run({ host: 'h' }), m.exports.build({ host: 'k' }, 1)]);
    };
    const want = run(JS);
    expect(want).toContain('cmd h tail');
    for (const kind of MUTATION_KINDS) expect(run(mutateText(kind, JS, 'js').text), kind).toBe(want);
  });

  it('kinds do what they say', () => {
    expect(mutateText('rename-locals', JS, 'js').text).toMatch(/function build\(v\d+_req, v\d+_extra\)/);
    expect(mutateText('alias-imports', JS, 'js').text).toContain('const cp_al = require(\'child_process\')');
    expect(mutateText('split-strings', JS, 'js').text).toMatch(/\('prefix' \+ '-value'\)/);
    const t = mutateText('template-concat', JS, 'js').text;
    expect(t).toContain('`cmd ${req.host} tail`');
    expect(t).toContain("'x ' + (req.host) + ' y'");
    expect(mutateText('quotes', JS, 'js').text).toContain('"prefix-value"');
    expect(mutateText('quotes', JS, 'js').text).toContain("'double'");
    expect(mutateText('encode-strings', JS, 'js').text).toMatch(/Buffer\.from\('[A-Za-z0-9+/=]+', 'base64'\)\.toString\(\)/);
    expect(mutateText('try-wrap', JS, 'js').text).toContain('} catch (__e');
    expect(mutateText('helper-sink', JS, 'js').text).toMatch(/const __helper\d+ = \(\) => \{\n\s+MARKER_4\(req\);/);
    expect(mutateText('helper-sink', JS, 'js').text).toMatch(/return __helper\d+\(\);/);
  });

  it('never touches the directive, require arguments or template-literal bodies', () => {
    for (const kind of ['split-strings', 'encode-strings', 'quotes'] as const) {
      const t = mutateText(kind, JS, 'js').text;
      expect(t.startsWith(`'use strict';`) || t.startsWith('"use strict";')).toBe(true);
      expect(t).toMatch(/require\(['"]path['"]\)/);
    }
  });

  it('encode-strings leaves sensitive lines alone', () => {
    const src = "const KEY = 'abcdefghijklmnop';\nconst other = 'abcdefghijklmnop';\n";
    const t = mutateText('encode-strings', src, 'js', new Set([1])).text.split('\n');
    expect(t[0]).toBe("const KEY = 'abcdefghijklmnop';");
    expect(t[1]).toContain('Buffer.from');
  });

  it('keeps multi-line template literals intact when re-indenting', () => {
    const src = 'function f() {\n  const s = `a\n   b`;\n  MARKER_1(s);\n}\n';
    const r = mutateText('reformat', src, 'js');
    expect(r.text).toContain('`a\n   b`');
    expect(r.text.split('\n')[r.map[4 - 1]! - 1]).toContain('MARKER_1');
  });

  it('TypeScript with types and tsx parse after every kind', () => {
    const ts = "import { exec as ex } from 'child_process';\nexport async function GET(req: Request): Promise<Response> {\n  const q: string = new URL(req.url).searchParams.get('q') ?? '';\n  MARKER_1(q);\n  return new Response('ok ' + q);\n}\n";
    for (const kind of MUTATION_KINDS) {
      const r = mutateText(kind, ts, 'ts');
      expect(checkSyntax(r.text, 'ts'), kind).toBeNull();
      expect(r.text.split('\n')[r.map[4 - 1]! - 1], kind).toContain('MARKER_1');
    }
    const tsx = "export default function P({ name }: { name: string }) {\n  const h = '<b>' + name;\n  return <div className=\"a\" dangerouslySetInnerHTML={{ __html: h }}>{`x ${name}`}</div>;\n}\n";
    for (const kind of MUTATION_KINDS) expect(checkSyntax(mutateText(kind, tsx, 'tsx').text, 'tsx'), kind).toBeNull();
  });
});

describe.skipIf(!py.available)('line mapping, syntax and behaviour: Python', () => {
  const runPy = (code: string): string => {
    const d = mkdtempSync(join(tmpdir(), 'acc-mut-test-'));
    try {
      const f = join(d, 'm.py');
      writeFileSync(f, code, 'utf8');
      return execFileSync('python', ['-I', f], { encoding: 'utf8' });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  };

  for (const kind of MUTATION_KINDS) {
    it(`${kind}: parses and markers are at their mapped lines`, () => {
      const r = mutateText(kind, PY, 'py');
      expect(r.rolledBack).toEqual([]);
      expect(checkSyntax(r.text, 'py')).toBeNull();
      expect(r.changed).toBe(true);
      const out = r.text.split('\n');
      for (const [line, n] of markers(PY)) expect(out[r.map[line - 1]! - 1]).toContain(`MARKER_${n}(`);
    });
  }

  it('running the original and each mutant prints the same thing', () => {
    const want = runPy(PY);
    expect(want).toContain('cmd h tail');
    for (const kind of MUTATION_KINDS) expect(runPy(mutateText(kind, PY, 'py').text), kind).toBe(want);
  });

  it('kinds do what they say', () => {
    expect(mutateText('rename-locals', PY, 'py').text).toMatch(/def build\(v\d+_host, v\d+_extra=1\)/);
    expect(mutateText('alias-imports', PY, 'py').text).toContain('import os as os_al');
    expect(mutateText('alias-imports', PY, 'py').text).toContain('import base64 as b64_al');
    expect(mutateText('split-strings', PY, 'py').text).toContain("('prefix' + '-value')");
    const t = mutateText('template-concat', PY, 'py').text;
    expect(t).toContain("f'cmd {host} tail'");
    expect(t).toContain("('x ' + str(host) + ' y')");
    expect(mutateText('quotes', PY, 'py').text).toContain('"prefix-value"');
    expect(mutateText('try-wrap', PY, 'py').text).toContain('    except Exception:');
    expect(mutateText('helper-sink', PY, 'py').text).toMatch(/def _helper_\d+\(\):\n\s+MARKER_4\(host\)/);
    expect(mutateText('encode-strings', PY, 'py').text).toMatch(/__import__\('base64'\)\.b64decode|bytes\.fromhex/);
  });

  it('decorated functions keep their parameter names (frameworks call them by keyword)', () => {
    const src = "@app.route('/u/<uid>')\ndef view(uid):\n    tmp = uid\n    MARKER_1(tmp)\n";
    const t = mutateText('rename-locals', src, 'py').text;
    expect(t).toContain('def view(uid):');
    expect(t).toMatch(/v\d+_tmp = uid/);
  });

  it('python text with multi-line strings is not re-indented inside the string', () => {
    const src = 'def f():\n    s = """a\n  b"""\n    MARKER_1(s)\n';
    const r = mutateText('reformat', src, 'py');
    expect(r.text).toContain('"""a\n  b"""');
    expect(checkSyntax(r.text, 'py')).toBeNull();
  });
});
