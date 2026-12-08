import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GroundTruth } from '../match.js';
import { generate, holdoutLinesByFile, selectDevIssues, stripHoldout } from './generate.js';

const SRC = `const cp = require('child_process');
const router = require('express').Router();

router.get('/dev1', (req, res) => {
  cp.exec('ping ' + req.query.h);
});

router.get('/hold', (req, res) => {
  HOLDOUT_SECRET_MARKER(req.query.h);
});

router.get('/dev2', (req, res) => {
  cp.exec('dig ' + req.query.d);
});
`;
const issue = (id: string, line: number, extra: Record<string, unknown> = {}) => ({ id, moduleId: '01', category: 'command-injection', file: 'src/a.js', line, severity: 'high' as const, confirmed: true, ...extra });
const GT: GroundTruth = {
  fixture: 'vuln-t',
  kind: 'vulnerable',
  language: 'javascript',
  issues: [
    issue('D1', 5), // unsplit: treated as dev
    issue('H1', 9, { split: 'holdout' }),
    issue('D2', 13, { split: 'dev' }),
    issue('X1', 5, { moduleId: '06' }),
    issue('U1', 5, { confirmed: false }),
  ],
  lookAlikes: [],
};

const root = mkdtempSync(join(tmpdir(), 'acc-gen-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('generate', () => {
  it('selects only module-01 confirmed dev or unsplit issues with a line', () => {
    expect(selectDevIssues(GT).map((i) => i.id)).toEqual(['D1', 'D2']);
    expect([...holdoutLinesByFile(GT).entries()]).toEqual([['src/a.js', [9]]]);
  });

  it('stripHoldout removes only the top-level block with the holdout line and reports a map', () => {
    const r = stripHoldout(SRC, 'js', [9]);
    expect(r.text).not.toContain('HOLDOUT_SECRET_MARKER');
    expect(r.blocks).toBe(1);
    expect(r.map[9 - 1]).toBe(0);
    const out = r.text.split('\n');
    expect(out[r.map[5 - 1]! - 1]).toContain('ping');
    expect(out[r.map[13 - 1]! - 1]).toContain('dig');
  });

  it('writes mutants with derived ground truth whose lines point at the same code, and never holdout code', () => {
    mkdirSync(join(root, 'fixtures', 'vuln-t', 'src'), { recursive: true });
    writeFileSync(join(root, 'fixtures', 'vuln-t', 'src', 'a.js'), SRC);
    writeFileSync(join(root, 'fixtures', 'vuln-t', 'ground-truth.json'), JSON.stringify(GT));
    const out = join(root, '.cache', 'mutants');
    const m = generate({ repoRoot: root, outDir: out, kinds: ['identity', 'comments', 'reformat', 'helper-sink', 'try-wrap', 'combo'] });
    expect(m.cases.map((c) => c.id)).toEqual(['D1', 'D2']);
    expect(m.holdoutBlocksStripped).toBe(1);
    expect(m.files.every((f) => f.valid === true)).toBe(true);
    for (const kind of m.kinds) {
      const text = readFileSync(join(out, kind, 'vuln-t', 'src', 'a.js'), 'utf8');
      expect(text).not.toContain('HOLDOUT_SECRET_MARKER');
      const gt = JSON.parse(readFileSync(join(out, '_gt', kind, 'vuln-t.json'), 'utf8')) as GroundTruth;
      expect(gt.issues.map((i) => i.id)).toEqual(['D1', 'D2']);
      expect(gt.issues.every((i) => i.split === 'dev')).toBe(true);
      const lines = text.split('\n');
      expect(lines[gt.issues[0]!.line! - 1]).toContain('ping');
      expect(lines[gt.issues[1]!.line! - 1]).toContain('dig');
    }
    const helper = m.cases[0]!.variants['helper-sink']!;
    expect(helper.affected).toBe(true);
    expect(m.cases[0]!.variants['identity']).toEqual({ line: 5 - 0, affected: false });
  });
});
