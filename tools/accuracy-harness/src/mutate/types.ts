export type Lang = 'js' | 'ts' | 'tsx' | 'py';

/** Kinds that rewrite tokens inside a line (line count never changes). */
export const INTRA_KINDS = ['rename-locals', 'alias-imports', 'split-strings', 'template-concat', 'quotes', 'encode-strings'] as const;
/** Kinds that insert, indent or wrap whole lines (line numbers shift; a map is computed). */
export const LINE_KINDS = ['comments', 'dead-code', 'reformat', 'try-wrap', 'helper-sink'] as const;
export type IntraKind = (typeof INTRA_KINDS)[number];
export type LineKind = (typeof LINE_KINDS)[number];
/** 'combo' applies a fixed stack of the others in sequence; 'identity' is the control (no change). */
export type MutationKind = IntraKind | LineKind | 'combo';
export const MUTATION_KINDS: readonly MutationKind[] = [...INTRA_KINDS, ...LINE_KINDS, 'combo'];
export const COMBO_STACK: readonly (IntraKind | LineKind)[] = [
  'alias-imports',
  'rename-locals',
  'template-concat',
  'split-strings',
  'quotes',
  'comments',
  'dead-code',
  'reformat',
];

/** One replacement inside a single line. line is 1-based; col/endCol are 0-based character offsets. */
export interface IntraEdit {
  line: number;
  col: number;
  endCol: number;
  text: string;
}

export interface StmtFact {
  /** 1-based; for decorated Python defs the first decorator line. */
  startLine: number;
  endLine: number;
  indent: string;
  depth: number;
  kind: 'expr' | 'return' | 'assign' | 'other';
  /** True when an inserted line before this statement is syntactically legal. */
  insertable: boolean;
  /** Direct child of a function body. */
  inFuncBody: boolean;
  /** No await / yield / walrus in the subtree (needed to move it into a helper). */
  plain: boolean;
  /** Directive prologue ('use strict') or docstring: never moved or preceded. */
  directive: boolean;
}

export interface Facts {
  stmts: StmtFact[];
  /** Lines that continue a multi-line string: never re-indented. */
  protectedLines: number[];
  /** Edits for the requested intra-line kind (empty when none apply). */
  edits: IntraEdit[];
}

export interface MutateResult {
  text: string;
  /** map[i] = new 1-based line of old line i+1, or 0 when the line was deleted. */
  map: number[];
  /** Old lines that a mutation edit touched or wrapped (used to tell "affected" cases from trivially unchanged ones). */
  touched: Set<number>;
  changed: boolean;
  /** Steps that were rolled back because the result did not parse. */
  rolledBack: string[];
}
