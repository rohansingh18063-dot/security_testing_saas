// Source metrics for modules 09 (Code quality) and 10 (Architecture).
// Usage: node metrics.mjs <root> <outfile>
//
// What it does: walks <root>, counts lines per source file, and for JavaScript/TypeScript files
// parses the text with the TypeScript compiler API to (a) estimate cyclomatic complexity per
// function and (b) record the line of every import statement (dependency-cruiser does not report
// import line numbers, as far as I know; architecture-parse.ts joins these lines to its edges).
//
// Why the TypeScript compiler API: it is already pinned in the image for madge, parses TS, TSX, JS
// and JSX with one dependency, and ts.createSourceFile is a pure parse step. It builds NO Program,
// resolves no modules and runs no plugins, config or project code. Nothing from the scanned
// repo is ever require()d, imported or evaluated.
//
// Complexity is a McCabe approximation: 1 + number of if / for / for-in / for-of / while / do /
// case (not default) / catch / ternary / && / || / ?? inside the function, not counting nested
// functions (they get their own score). It is an estimate for prioritising reading, not a
// measurement of bugs. Python, Go etc. get line counts only (no complexity, no imports).
//
// Limits protect the worker from hostile repos: file count, per-file size, total bytes, depth,
// wall-clock time. Hitting any limit sets truncated=true and lists the reason.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export const LIMITS = {
  maxFiles: 20000,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxDepth: 30,
  maxMillis: 120000,
  maxLargeFiles: 200,
  maxComplexFunctions: 500,
  maxImportEntries: 150000,
  largeFileFloor: 500, // record files from this many lines; the adapter decides what is a finding
  complexityFloor: 15, // record functions from this score; the adapter decides what is a finding
  maxNameLength: 100,
};

// Directories that are not the team's own code (kept in step with depcruise.config.cjs).
const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', 'coverage', 'vendor',
  '.venv', 'venv', '__pycache__', '.turbo', '.cache',
]);
const JS_TS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
// Other languages: line counts only.
const OTHER_EXTS = new Set(['.py', '.go', '.java', '.rb', '.php', '.cs', '.rs', '.kt', '.swift', '.c', '.cc', '.cpp', '.h']);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const clean = (s, max) => String(s).replace(CONTROL, ' ').slice(0, max);

/** Count lines the way editors show them (a trailing newline does not add a line). */
export function countLines(text) {
  if (text.length === 0) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  if (text.charCodeAt(text.length - 1) === 10) n--;
  return n;
}

function functionName(node, sf) {
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (node.name) return clean(node.name.getText(sf), LIMITS.maxNameLength);
  const p = node.parent;
  if (p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.name) {
    return clean(p.name.getText(sf), LIMITS.maxNameLength);
  }
  return '<anonymous>';
}

function isFunctionLike(node) {
  return (
    ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)
  );
}

function addsBranch(node) {
  switch (node.kind) {
    case ts.SyntaxKind.IfStatement:
    case ts.SyntaxKind.ForStatement:
    case ts.SyntaxKind.ForInStatement:
    case ts.SyntaxKind.ForOfStatement:
    case ts.SyntaxKind.WhileStatement:
    case ts.SyntaxKind.DoStatement:
    case ts.SyntaxKind.CaseClause: // `default:` is a DefaultClause and is not counted
    case ts.SyntaxKind.CatchClause:
    case ts.SyntaxKind.ConditionalExpression:
      return true;
    case ts.SyntaxKind.BinaryExpression: {
      const op = node.operatorToken.kind;
      return (
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken
      );
    }
    default:
      return false;
  }
}

/**
 * Parse one JS/TS source text. Returns { imports: Map<specifier, firstLine>, functions: [...] }.
 * Pure: no filesystem access. May throw (e.g. stack overflow on absurdly nested input); the caller
 * catches and counts the file as skipped.
 */
export function analyseSource(text, fileName) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, /* setParentNodes */ true);
  const imports = new Map();
  const functions = [];
  const stack = [];

  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const record = (spec, node) => {
    if (typeof spec === 'string' && spec.length > 0 && spec.length <= 300 && !imports.has(spec)) {
      imports.set(spec, lineOf(node));
    }
  };

  function visit(node) {
    // --- imports (static text patterns only; nothing is resolved or executed)
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      record(node.moduleSpecifier.text, node);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      record(node.moduleSpecifier.text, node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      record(node.moduleReference.expression.text, node);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        record(node.arguments[0].text, node);
      }
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      record(node.argument.literal.text, node);
    }

    // --- complexity
    if (isFunctionLike(node)) {
      const frame = { name: functionName(node, sf), line: lineOf(node), complexity: 1 };
      stack.push(frame);
      ts.forEachChild(node, visit);
      stack.pop();
      functions.push(frame);
      return;
    }
    if (stack.length > 0 && addsBranch(node)) stack[stack.length - 1].complexity++;
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return { imports, functions };
}

/** Walk <root> without following symlinks. Returns { files: [{abs, rel, ext}], skipped, truncated }. */
async function walk(root, deadline) {
  const files = [];
  const skipped = { symlink: 0, excluded_dir: 0, too_deep: 0, too_large: 0, binary: 0, parse_error: 0, minified_or_types: 0 };
  const reasons = [];
  const queue = [{ abs: root, rel: '', depth: 0 }];
  while (queue.length > 0) {
    if (Date.now() > deadline) { reasons.push('time_limit'); break; }
    const { abs, rel, depth } = queue.pop();
    let entries;
    try {
      entries = await fs.readdir(abs, { withFileTypes: true });
    } catch {
      continue; // unreadable directory: skip it, never fail the whole scan
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { skipped.symlink++; continue; }
      if (e.isDirectory()) {
        if (EXCLUDED_DIRS.has(e.name)) { skipped.excluded_dir++; continue; }
        if (depth + 1 > LIMITS.maxDepth) { skipped.too_deep++; continue; }
        queue.push({ abs: path.join(abs, e.name), rel: childRel, depth: depth + 1 });
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!JS_TS_EXTS.has(ext) && !OTHER_EXTS.has(ext)) continue;
        if (files.length >= LIMITS.maxFiles) { if (!reasons.includes('file_limit')) reasons.push('file_limit'); continue; }
        files.push({ abs: path.join(abs, e.name), rel: childRel, ext });
      }
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, skipped, reasons };
}

/** Run the whole analysis on a directory and return the metrics document (not yet written). */
export async function collectMetrics(root) {
  const deadline = Date.now() + LIMITS.maxMillis;
  const { files, skipped, reasons } = await walk(root, deadline);

  let filesAnalysed = 0;
  let jsTsParsed = 0;
  let totalBytes = 0;
  let importEntries = 0;
  const analysedJsTs = [];
  const largeFiles = [];
  const complexFunctions = [];
  const importLines = {};

  for (const f of files) {
    if (Date.now() > deadline) { if (!reasons.includes('time_limit')) reasons.push('time_limit'); break; }
    let st;
    try { st = await fs.lstat(f.abs); } catch { continue; }
    if (!st.isFile()) continue; // re-checked: a symlink swapped in after readdir is skipped
    if (st.size > LIMITS.maxFileBytes) { skipped.too_large++; continue; }
    if (totalBytes + st.size > LIMITS.maxTotalBytes) { if (!reasons.includes('byte_limit')) reasons.push('byte_limit'); break; }
    let text;
    try { text = await fs.readFile(f.abs, 'utf8'); } catch { continue; }
    totalBytes += st.size;
    if (text.slice(0, 8000).includes('\u0000')) { skipped.binary++; continue; }

    const isJsTs = JS_TS_EXTS.has(f.ext);
    // Declaration files and minified bundles are generated, not hand-written code.
    if (isJsTs && (/\.d\.[cm]?ts$/.test(f.rel) || /\.min\.[cm]?js$/.test(f.rel))) { skipped.minified_or_types++; continue; }

    const lines = countLines(text);
    filesAnalysed++;
    if (lines >= LIMITS.largeFileFloor) largeFiles.push({ file: f.rel, lines });

    if (!isJsTs) continue;
    try {
      const r = analyseSource(text, f.rel);
      jsTsParsed++;
      analysedJsTs.push(f.rel);
      for (const fn of r.functions) {
        if (fn.complexity >= LIMITS.complexityFloor) {
          complexFunctions.push({ file: f.rel, name: fn.name, line: fn.line, complexity: fn.complexity });
        }
      }
      if (r.imports.size > 0 && importEntries + r.imports.size <= LIMITS.maxImportEntries) {
        // Object.create(null): a hostile specifier such as "__proto__" stays an ordinary key.
        const m = Object.create(null);
        for (const [spec, line] of r.imports) m[spec] = line;
        importLines[f.rel] = m;
        importEntries += r.imports.size;
      } else if (r.imports.size > 0 && !reasons.includes('import_line_limit')) {
        reasons.push('import_line_limit');
      }
    } catch {
      skipped.parse_error++; // e.g. recursion limit on pathological nesting
    }
  }

  const byFile = (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  largeFiles.sort((a, b) => b.lines - a.lines || byFile(a, b));
  complexFunctions.sort((a, b) => b.complexity - a.complexity || byFile(a, b) || a.line - b.line);
  if (largeFiles.length > LIMITS.maxLargeFiles) reasons.push('large_files_list_capped');
  if (complexFunctions.length > LIMITS.maxComplexFunctions) reasons.push('complex_functions_list_capped');

  return {
    schema: 'quality-metrics/1',
    toolVersions: { typescript: ts.version },
    filesAnalysed,
    jsTsFilesParsed: jsTsParsed,
    files: analysedJsTs,
    largeFiles: largeFiles.slice(0, LIMITS.maxLargeFiles),
    complexFunctions: complexFunctions.slice(0, LIMITS.maxComplexFunctions),
    importLines,
    skipped,
    truncated: reasons.length > 0,
    truncatedReasons: reasons,
  };
}

async function main() {
  const [root, outFile] = process.argv.slice(2);
  if (!root || !outFile) {
    process.stderr.write('usage: node metrics.mjs <root> <outfile>\n');
    process.exit(2);
  }
  const doc = await collectMetrics(root);
  await fs.writeFile(outFile, JSON.stringify(doc));
}

// Run only when started from the command line, not when a test imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Generic message on purpose: error text could quote repo content.
    process.stderr.write('metrics: failed\n');
    process.exit(1);
  });
}
