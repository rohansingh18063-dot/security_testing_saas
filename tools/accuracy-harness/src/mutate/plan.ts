import { emptyOps, pushTo, touchRange, type LineOps } from './lineedit.js';
import type { Facts, Lang, LineKind, StmtFact } from './types.js';

const isPy = (l: Lang): boolean => l === 'py';

/** Statements that share a start line (and, for brace languages, an end line) with another statement are skipped. */
function crowded(s: StmtFact, all: StmtFact[], wrap: boolean, lang: Lang): boolean {
  return all.some((t) => {
    if (t === s) return false;
    if (t.startLine === s.startLine) return true;
    if (!wrap) return false;
    const encloses = t.startLine < s.startLine && t.endLine >= s.endLine;
    if (isPy(lang) && encloses) return false; // python has no closing token: a parent may end on the child's line
    if (t.endLine === s.startLine || t.startLine === s.endLine) return true;
    return !isPy(lang) && t.endLine === s.endLine;
  });
}

const hasTab = (facts: Facts): boolean => facts.stmts.some((s) => s.indent.includes('\t'));

export function planComments(facts: Facts, lang: Lang): LineOps {
  const ops = emptyOps();
  const mark = isPy(lang) ? '#' : '//';
  let n = 0;
  for (const s of facts.stmts) {
    if (!s.insertable || s.directive || crowded(s, facts.stmts, false, lang)) continue;
    pushTo(ops.before, s.startLine, `${s.indent}${mark} audit mutation note ${++n}: unrelated to the code below`);
    touchRange(ops, s.startLine, s.endLine);
  }
  return ops;
}

export function planDeadCode(facts: Facts, lang: Lang): LineOps {
  const ops = emptyOps();
  let n = 0;
  for (const s of facts.stmts) {
    if (!s.insertable || s.directive || crowded(s, facts.stmts, false, lang)) continue;
    n++;
    const ind = s.indent;
    if (isPy(lang)) {
      if (n % 2 === 0) pushTo(ops.before, s.startLine, `${ind}_dead_${n} = [v * 2 for v in (1, 2, 3)]`);
      else pushTo(ops.before, s.startLine, `${ind}if False:`, `${ind}    _dead_${n} = len('unused')`);
    } else if (n % 2 === 0) {
      pushTo(ops.before, s.startLine, `${ind}const __dead_${n} = [1, 2, 3].map((v) => v * 2);`);
    } else {
      pushTo(ops.before, s.startLine, `${ind}if (false) { void ${n}; }`);
    }
    touchRange(ops, s.startLine, s.endLine);
  }
  return ops;
}

/** Whitespace: indentation doubled outside multi-line strings, and a blank line after each statement. */
export function planReformat(facts: Facts, lang: Lang, lines: string[]): LineOps {
  const ops = emptyOps();
  if (hasTab(facts) || lines.some((l) => /^\t/.test(l))) return ops; // mixed indentation: leave as is
  const prot = new Set(facts.protectedLines);
  lines.forEach((l, i) => {
    const n = i + 1;
    const m = /^( +)\S/.exec(l);
    if (m && !prot.has(n)) {
      ops.replace.set(n, ' '.repeat(m[1]!.length * 2) + l.slice(m[1]!.length));
      ops.touched.add(n);
    }
  });
  const ends = new Set<number>();
  for (const s of facts.stmts) {
    if (!ends.has(s.endLine)) {
      ends.add(s.endLine);
      pushTo(ops.after, s.endLine, '');
      touchRange(ops, s.startLine, s.endLine);
    }
  }
  void lang;
  return ops;
}

type WrapMode = 'try-wrap' | 'helper-sink';

/** Wrap simple statements in try/catch, or move them into a local helper that is called in place. */
export function planWrap(mode: WrapMode, facts: Facts, lang: Lang, lines: string[]): LineOps {
  const ops = emptyOps();
  const py = isPy(lang);
  if (py && (hasTab(facts) || lines.some((l) => /^\t/.test(l)))) return ops;
  const prot = new Set(facts.protectedLines);
  const eligible = facts.stmts
    .filter((s) => {
      if (!s.insertable || s.directive || crowded(s, facts.stmts, true, lang)) return false;
      if (mode === 'helper-sink') return (s.kind === 'expr' || s.kind === 'return') && s.inFuncBody && s.plain;
      return py ? s.kind !== 'other' : s.kind === 'expr' || s.kind === 'return';
    })
    .sort((a, b) => a.depth - b.depth || a.startLine - b.startLine);
  const delta = new Map<number, number>();
  const afterBlocks: { line: number; depth: number; lines: string[] }[] = [];
  let n = 0;
  for (const s of eligible) {
    n++;
    const extra = delta.get(s.startLine) ?? 0;
    const ind = s.indent + (py ? ' '.repeat(extra) : '');
    const last = lines[s.endLine - 1] ?? '';
    void last;
    if (mode === 'try-wrap') {
      if (py) {
        pushTo(ops.before, s.startLine, `${ind}try:`);
        afterBlocks.push({ line: s.endLine, depth: s.depth, lines: [`${ind}except Exception:`, `${ind}    raise`] });
      } else {
        pushTo(ops.before, s.startLine, `${ind}try {`);
        afterBlocks.push({ line: s.endLine, depth: s.depth, lines: [`${ind}} catch (__e${n}) { throw __e${n}; }`] });
      }
    } else if (py) {
      pushTo(ops.before, s.startLine, `${ind}def _helper_${n}():`);
      afterBlocks.push({ line: s.endLine, depth: s.depth, lines: [`${ind}${s.kind === 'return' ? 'return ' : ''}_helper_${n}()`] });
    } else {
      pushTo(ops.before, s.startLine, `${ind}const __helper${n} = () => {`);
      afterBlocks.push({ line: s.endLine, depth: s.depth, lines: [`${ind}};`, `${ind}${s.kind === 'return' ? 'return ' : ''}__helper${n}();`] });
    }
    if (py) for (let l = s.startLine; l <= s.endLine; l++) if (!prot.has(l)) delta.set(l, (delta.get(l) ?? 0) + 4);
    touchRange(ops, s.startLine, s.endLine);
  }
  // inner blocks close first
  afterBlocks.sort((a, b) => b.depth - a.depth);
  for (const b of afterBlocks) pushTo(ops.after, b.line, ...b.lines);
  if (py) for (const [l, d] of delta) ops.indent.set(l, d);
  return ops;
}

export function planLine(kind: LineKind, facts: Facts, lang: Lang, lines: string[]): LineOps {
  switch (kind) {
    case 'comments': return planComments(facts, lang);
    case 'dead-code': return planDeadCode(facts, lang);
    case 'reformat': return planReformat(facts, lang, lines);
    case 'try-wrap': return planWrap('try-wrap', facts, lang, lines);
    case 'helper-sink': return planWrap('helper-sink', facts, lang, lines);
  }
}
