/**
 * Enclosing-symbol lookup for the context builder, using web-tree-sitter (WASM) for JS/TS/TSX/Python.
 *
 * Everything here is optional and fails soft: if web-tree-sitter is not installed, a grammar .wasm is
 * missing, the source does not parse, or anything throws, `enclosing` returns null and the builder falls
 * back to a plain line window. A parse failure must never fail an audit or an AI request.
 *
 * UNVERIFIED (nothing was installed or run while this was written): the web-tree-sitter API changed shape
 * between 0.20.x (default export, `Parser.Language.load`) and 0.25.x (named exports `Parser`, `Language`).
 * Both are handled below with structural types. TODO(pin on first install): pin web-tree-sitter and the
 * grammar package (tree-sitter-wasms provides tree-sitter-<lang>.wasm files; confirm names), then delete
 * the branch that does not apply.
 */

export type AiLanguage = 'javascript' | 'typescript' | 'tsx' | 'python';

const EXT_LANG: Record<string, AiLanguage> = {
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'tsx',
  '.py': 'python',
};

export function languageForPath(path: string): AiLanguage | null {
  const i = path.lastIndexOf('.');
  if (i < 0) return null;
  return EXT_LANG[path.slice(i).toLowerCase()] ?? null;
}

export interface EnclosingResult {
  /** 1-based inclusive lines of the enclosing function/method (or class when no function encloses). */
  startLine: number;
  endLine: number;
  kind: string;
  /** Top-level import statements range (first to last), or null. */
  imports: { startLine: number; endLine: number } | null;
  /** The tree had syntax errors somewhere (the range is still usable but is reported as 'ast_partial'). */
  hasError: boolean;
}

export interface SymbolParser {
  enclosing(args: {
    source: string;
    language: AiLanguage;
    startLine: number;
    endLine: number;
  }): Promise<EnclosingResult | null>;
}

/** Minimal structural view of a tree-sitter node (both API generations). */
export interface TsNodeLike {
  type: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  parent: TsNodeLike | null;
  namedChildren: TsNodeLike[];
  hasError?: boolean | (() => boolean);
  descendantForPosition(start: { row: number; column: number }, end?: { row: number; column: number }): TsNodeLike | null;
}

const FUNCTION_TYPES: Record<AiLanguage, Set<string>> = {
  javascript: new Set(['function_declaration', 'generator_function_declaration', 'method_definition', 'arrow_function', 'function_expression', 'function']),
  typescript: new Set(['function_declaration', 'generator_function_declaration', 'method_definition', 'arrow_function', 'function_expression', 'function', 'function_signature']),
  tsx: new Set(['function_declaration', 'generator_function_declaration', 'method_definition', 'arrow_function', 'function_expression', 'function']),
  python: new Set(['function_definition']),
};
const CLASS_TYPES = new Set(['class_declaration', 'class', 'class_definition', 'abstract_class_declaration']);
/** Parents that belong to the same statement as the function (decorators, export, `const f = () =>`). */
const WRAPPER_TYPES = new Set(['variable_declarator', 'lexical_declaration', 'variable_declaration', 'export_statement', 'decorated_definition']);
const IMPORT_TYPES = new Set(['import_statement', 'import_from_statement', 'future_import_statement']);

function nodeHasError(n: TsNodeLike): boolean {
  const h = n.hasError;
  return typeof h === 'function' ? h.call(n) : h === true;
}

/**
 * Pure tree walk, separated from WASM loading so it is unit-testable with a fake tree.
 * Returns null when no function/class covers the finding lines.
 */
export function findEnclosing(
  root: TsNodeLike,
  language: AiLanguage,
  lines: string[],
  startLine: number,
  endLine: number,
): EnclosingResult | null {
  const row0 = Math.max(0, startLine - 1);
  const text = lines[row0] ?? '';
  const col = Math.max(0, text.search(/\S/));
  let node: TsNodeLike | null = root.descendantForPosition({ row: row0, column: col });
  const covers = (n: TsNodeLike) => n.startPosition.row <= startLine - 1 && n.endPosition.row >= endLine - 1;

  let fn: TsNodeLike | null = null;
  let cls: TsNodeLike | null = null;
  while (node) {
    if (covers(node)) {
      if (!fn && FUNCTION_TYPES[language].has(node.type)) fn = node;
      if (!cls && CLASS_TYPES.has(node.type)) cls = node;
    }
    if (fn) break; // innermost covering function wins
    node = node.parent;
  }
  let chosen = fn ?? cls;
  if (!chosen) return null;

  while (chosen.parent && WRAPPER_TYPES.has(chosen.parent.type)) chosen = chosen.parent;

  let first = Infinity;
  let last = -1;
  for (const c of root.namedChildren) {
    if (IMPORT_TYPES.has(c.type)) {
      first = Math.min(first, c.startPosition.row);
      last = Math.max(last, c.endPosition.row);
    }
  }
  return {
    startLine: chosen.startPosition.row + 1,
    endLine: chosen.endPosition.row + 1,
    kind: chosen.type,
    imports: last >= 0 ? { startLine: first + 1, endLine: last + 1 } : null,
    hasError: nodeHasError(root) || nodeHasError(chosen),
  };
}

// --- WASM loader -----------------------------------------------------------------------------------

/** grammar file per language inside wasmDir. TODO(pin on first install): confirm names for the chosen grammar package. */
const GRAMMAR_FILE: Record<AiLanguage, string> = {
  javascript: 'tree-sitter-javascript.wasm',
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  python: 'tree-sitter-python.wasm',
};

interface TsParserLike {
  setLanguage(lang: unknown): void;
  parse(source: string): { rootNode: TsNodeLike; delete?: () => void } | null;
}

export interface TreeSitterOptions {
  /** Directory that contains the grammar .wasm files (and, optionally, tree-sitter.wasm). */
  wasmDir: string;
  /** Joins wasmDir and a file name. Injected for tests; defaults to a simple '/' join. */
  joinPath?: (dir: string, file: string) => string;
  /**
   * Loads the web-tree-sitter module. Default is a dynamic import by variable specifier so that the
   * package is NOT required at type-check time and the worker runs without it (line-window fallback).
   */
  importModule?: () => Promise<Record<string, unknown>>;
}

const defaultImport = async (): Promise<Record<string, unknown>> => {
  const spec = 'web-tree-sitter';
  return (await import(spec)) as Record<string, unknown>;
};

/**
 * Creates a SymbolParser backed by web-tree-sitter, or null when the module cannot be loaded.
 * Initialisation is lazy and memoised; a failure is remembered so every later call is a cheap null.
 */
export function createTreeSitterSymbolParser(opts: TreeSitterOptions): SymbolParser {
  const join = opts.joinPath ?? ((d: string, f: string) => `${d.replace(/[\\/]+$/, '')}/${f}`);
  const importModule = opts.importModule ?? defaultImport;
  let ready: Promise<{ ParserCtor: new () => TsParserLike; LanguageApi: { load(p: string): Promise<unknown> } } | null> | null = null;
  const parsers = new Map<AiLanguage, TsParserLike | null>();

  async function init() {
    try {
      const mod = await importModule();
      const ParserCtor = (mod['Parser'] ?? mod['default']) as
        | ((new () => TsParserLike) & { init?: () => Promise<void>; Language?: { load(p: string): Promise<unknown> } })
        | undefined;
      if (!ParserCtor) return null;
      if (typeof ParserCtor.init === 'function') await ParserCtor.init();
      // 0.25.x: named `Language`; 0.20.x-0.24.x: `Parser.Language`.
      const LanguageApi = (mod['Language'] ?? ParserCtor.Language) as { load(p: string): Promise<unknown> } | undefined;
      if (!LanguageApi) return null;
      return { ParserCtor, LanguageApi };
    } catch {
      return null;
    }
  }

  async function parserFor(language: AiLanguage): Promise<TsParserLike | null> {
    if (parsers.has(language)) return parsers.get(language) ?? null;
    ready ??= init();
    const api = await ready;
    if (!api) {
      parsers.set(language, null);
      return null;
    }
    try {
      const lang = await api.LanguageApi.load(join(opts.wasmDir, GRAMMAR_FILE[language]));
      const p = new api.ParserCtor();
      p.setLanguage(lang);
      parsers.set(language, p);
      return p;
    } catch {
      parsers.set(language, null); // grammar missing/corrupt: remembered, line window used
      return null;
    }
  }

  return {
    async enclosing({ source, language, startLine, endLine }) {
      try {
        const parser = await parserFor(language);
        if (!parser) return null;
        const tree = parser.parse(source);
        if (!tree) return null;
        try {
          return findEnclosing(tree.rootNode, language, source.split(/\r\n|\r|\n/), startLine, endLine);
        } finally {
          tree.delete?.(); // frees WASM memory (method exists on real trees)
        }
      } catch {
        return null;
      }
    },
  };
}
