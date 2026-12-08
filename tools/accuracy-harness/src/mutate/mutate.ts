import { jsFacts, checkJs } from './facts-js.js';
import { pyFacts, checkPy } from './facts-py.js';
import { applyIntra, applyLineOps, composeMaps, composeTouched, identityMap, splitDoc } from './lineedit.js';
import { planLine } from './plan.js';
import { COMBO_STACK, INTRA_KINDS, LINE_KINDS, type Facts, type IntraKind, type Lang, type LineKind, type MutateResult, type MutationKind } from './types.js';

export const langOf = (file: string): Lang | null => {
  const m = /\.([a-z]+)$/i.exec(file);
  switch (m?.[1]?.toLowerCase()) {
    case 'js': case 'cjs': case 'mjs': case 'jsx': return 'js';
    case 'ts': return 'ts';
    case 'tsx': return 'tsx';
    case 'py': return 'py';
    default: return null;
  }
};

export function getFacts(text: string, lang: Lang, kind?: IntraKind, sensitive: Set<number> = new Set()): Facts {
  return lang === 'py' ? pyFacts(text, kind, sensitive) : jsFacts(text, lang, kind, sensitive);
}

/** Syntax check: TypeScript parser for JS/TS, python ast for Python. Returns an error message or null. */
export function checkSyntax(text: string, lang: Lang): string | null {
  return lang === 'py' ? checkPy(text) : checkJs(text, lang);
}

const isIntra = (k: string): k is IntraKind => (INTRA_KINDS as readonly string[]).includes(k);
const isLine = (k: string): k is LineKind => (LINE_KINDS as readonly string[]).includes(k);

interface Step {
  text: string;
  map: number[];
  touched: Set<number>;
}

function applyOne(kind: IntraKind | LineKind, text: string, lang: Lang, sensitive: Set<number>): Step {
  const n = splitDoc(text).lines.length;
  if (isIntra(kind)) {
    const facts = getFacts(text, lang, kind, sensitive);
    const touched = new Set<number>(facts.edits.map((e) => e.line));
    return { text: applyIntra(text, facts.edits), map: identityMap(n), touched };
  }
  const facts = getFacts(text, lang);
  const ops = planLine(kind, facts, lang, splitDoc(text).lines);
  const r = applyLineOps(text, ops);
  return { text: r.text, map: r.map, touched: ops.touched };
}

const remap = (set: Set<number>, map: number[]): Set<number> => {
  const out = new Set<number>();
  for (const l of set) {
    const v = map[l - 1];
    if (v) out.add(v);
  }
  return out;
};

/**
 * Apply one mutation kind to a source file. `sensitiveLines` (1-based, in the input numbering) are never encoded.
 * Every step is syntax-checked; a step whose output does not parse is rolled back and listed in `rolledBack`.
 */
export function mutateText(kind: MutationKind | 'identity', text: string, lang: Lang, sensitiveLines: Set<number> = new Set()): MutateResult {
  const n0 = splitDoc(text).lines.length;
  if (kind === 'identity') return { text, map: identityMap(n0), touched: new Set(), changed: false, rolledBack: [] };
  const steps: (IntraKind | LineKind)[] = kind === 'combo' ? [...COMBO_STACK] : [kind];
  let cur = text;
  let map = identityMap(n0);
  let touched = new Set<number>();
  let sens = sensitiveLines;
  const rolledBack: string[] = [];
  for (const s of steps) {
    let step: Step;
    try {
      step = applyOne(s, cur, lang, sens);
    } catch (e) {
      rolledBack.push(`${s}: ${(e as Error).message.slice(0, 120)}`);
      continue;
    }
    if (step.text === cur) continue;
    const err = checkSyntax(step.text, lang);
    if (err) {
      rolledBack.push(`${s}: ${err.slice(0, 120)}`);
      continue;
    }
    touched = composeTouched(touched, map, step.touched);
    map = composeMaps(map, step.map);
    sens = remap(sens, step.map);
    cur = step.text;
  }
  return { text: cur, map, touched, changed: cur !== text, rolledBack };
}
