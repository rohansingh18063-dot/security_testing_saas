import type { IntraEdit } from './types.js';

export interface Doc {
  lines: string[];
  eol: string;
  trailingNewline: boolean;
}

export function splitDoc(text: string): Doc {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = text.endsWith('\n');
  const lines = text.split(/\r?\n/);
  if (trailingNewline) lines.pop();
  return { lines, eol, trailingNewline };
}

export function joinDoc(d: Doc): string {
  return d.lines.join(d.eol) + (d.trailingNewline ? d.eol : '');
}

/** Apply same-line edits. Overlapping edits throw (planners must emit disjoint edits). Line count is unchanged. */
export function applyIntra(text: string, edits: IntraEdit[]): string {
  if (edits.length === 0) return text;
  const doc = splitDoc(text);
  const byLine = new Map<number, IntraEdit[]>();
  for (const e of edits) {
    if (e.line < 1 || e.line > doc.lines.length) throw new RangeError(`edit line ${e.line} out of range`);
    (byLine.get(e.line) ?? byLine.set(e.line, []).get(e.line)!).push(e);
  }
  for (const [ln, es] of byLine) {
    es.sort((a, b) => b.col - a.col);
    let s = doc.lines[ln - 1]!;
    let limit = s.length + 1;
    for (const e of es) {
      if (e.endCol > limit || e.col > e.endCol) throw new RangeError(`overlapping or invalid edit on line ${ln}`);
      s = s.slice(0, e.col) + e.text + s.slice(e.endCol);
      limit = e.col;
    }
    doc.lines[ln - 1] = s;
  }
  return joinDoc(doc);
}

export interface LineOps {
  /** Lines inserted before / after an old line (1-based), in output order. */
  before: Map<number, string[]>;
  after: Map<number, string[]>;
  /** Spaces added to the start of a non-empty old line. */
  indent: Map<number, number>;
  /** Replacement text for the whole old line (used by re-indentation). */
  replace: Map<number, string>;
  deleted: Set<number>;
  touched: Set<number>;
}

export const emptyOps = (): LineOps => ({
  before: new Map(),
  after: new Map(),
  indent: new Map(),
  replace: new Map(),
  deleted: new Set(),
  touched: new Set(),
});

export function pushTo(m: Map<number, string[]>, line: number, ...vals: string[]): void {
  const cur = m.get(line);
  if (cur) cur.push(...vals);
  else m.set(line, [...vals]);
}

export function touchRange(ops: LineOps, from: number, to: number): void {
  for (let i = from; i <= to; i++) ops.touched.add(i);
}

/** Apply line-level operations; returns the new text and map[i] = new line of old line i+1 (0 if deleted). */
export function applyLineOps(text: string, ops: LineOps): { text: string; map: number[] } {
  const doc = splitDoc(text);
  const out: string[] = [];
  const map: number[] = [];
  doc.lines.forEach((orig, idx) => {
    const n = idx + 1;
    out.push(...(ops.before.get(n) ?? []));
    if (ops.deleted.has(n)) {
      map.push(0);
    } else {
      let l = ops.replace.get(n) ?? orig;
      const d = ops.indent.get(n) ?? 0;
      if (d > 0 && l.trim() !== '') l = ' '.repeat(d) + l;
      out.push(l);
      map.push(out.length);
    }
    out.push(...(ops.after.get(n) ?? []));
  });
  return { text: joinDoc({ ...doc, lines: out }), map };
}

export const identityMap = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

/** map1 then map2. A deleted line (0) stays deleted. */
export function composeMaps(m1: number[], m2: number[]): number[] {
  return m1.map((v) => (v === 0 ? 0 : (m2[v - 1] ?? 0)));
}

/** Touched lines of step 2 (numbered after step 1) pulled back to step-1 numbering, unioned with step 1's own. */
export function composeTouched(t1: Set<number>, m1: number[], t2: Set<number>): Set<number> {
  const out = new Set(t1);
  m1.forEach((v, i) => {
    if (v !== 0 && t2.has(v)) out.add(i + 1);
  });
  return out;
}
