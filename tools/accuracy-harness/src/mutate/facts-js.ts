import ts from 'typescript';
import type { Facts, IntraEdit, IntraKind, Lang, StmtFact } from './types.js';

const scriptKind = (lang: Lang): ts.ScriptKind => (lang === 'tsx' ? ts.ScriptKind.TSX : lang === 'ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS);

export function parseJs(text: string, lang: Lang): ts.SourceFile {
  return ts.createSourceFile(`x.${lang}`, text, ts.ScriptTarget.ESNext, true, scriptKind(lang));
}

/** Syntax check (no type check). Returns an error message or null. */
export function checkJs(text: string, lang: Lang): string | null {
  const r = ts.transpileModule(text, {
    fileName: `x.${lang === 'js' ? 'jsx' : lang}`,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.Preserve, allowJs: true, module: ts.ModuleKind.ESNext },
  });
  const d = (r.diagnostics ?? []).find((x) => x.category === ts.DiagnosticCategory.Error);
  return d ? ts.flattenDiagnosticMessageText(d.messageText, '\n') : null;
}

const lineOf = (sf: ts.SourceFile, pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;
const colOf = (sf: ts.SourceFile, pos: number): number => sf.getLineAndCharacterOfPosition(pos).character;
const singleLine = (sf: ts.SourceFile, n: ts.Node): boolean => lineOf(sf, n.getStart(sf)) === lineOf(sf, n.getEnd());

function hasStatements(n: ts.Node): n is ts.Node & { statements: ts.NodeArray<ts.Statement> } {
  return ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n);
}

function containsAwaitOrYield(n: ts.Node): boolean {
  let found = false;
  const v = (x: ts.Node): void => {
    if (found) return;
    if (ts.isAwaitExpression(x) || ts.isYieldExpression(x)) {
      found = true;
      return;
    }
    ts.forEachChild(x, v);
  };
  v(n);
  return found;
}

function collectStmts(sf: ts.SourceFile, text: string): StmtFact[] {
  const lines = text.split(/\r?\n/);
  const out: StmtFact[] = [];
  const walk = (n: ts.Node, depth: number): void => {
    let d = depth;
    if (hasStatements(n)) {
      n.statements.forEach((s, i) => {
        const start = lineOf(sf, s.getStart(sf));
        const isDirective =
          ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && n.statements.slice(0, i).every((p) => ts.isExpressionStatement(p) && ts.isStringLiteral(p.expression));
        out.push({
          startLine: start,
          endLine: lineOf(sf, s.getEnd()),
          indent: /^[ \t]*/.exec(lines[start - 1] ?? '')![0],
          depth,
          kind: ts.isExpressionStatement(s) ? 'expr' : ts.isReturnStatement(s) ? 'return' : 'other',
          insertable: true,
          inFuncBody: ts.isBlock(n) && ts.isFunctionLike(n.parent),
          plain: !containsAwaitOrYield(s),
          directive: isDirective,
        });
      });
      d = depth + 1;
    }
    ts.forEachChild(n, (c) => walk(c, d));
  };
  walk(sf, 0);
  return out;
}

function protectedLines(sf: ts.SourceFile): number[] {
  const set = new Set<number>();
  const mark = (n: ts.Node): void => {
    const a = lineOf(sf, n.getStart(sf));
    const b = lineOf(sf, n.getEnd());
    for (let i = a + 1; i <= b; i++) set.add(i);
  };
  const v = (n: ts.Node): void => {
    if (ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n) || ts.isStringLiteral(n) || ts.isJsxText(n)) mark(n);
    ts.forEachChild(n, v);
  };
  v(sf);
  return [...set];
}

const isTypePos = (n: ts.Node): boolean => {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (ts.isTypeNode(p) && !ts.isExpressionWithTypeArguments(p)) return true;
  return false;
};

/** True when this identifier is a value reference or binding (not a property name, label or type name). */
function isValueIdent(id: ts.Identifier): boolean {
  const p = id.parent;
  if (!p || isTypePos(id)) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isQualifiedName(p)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p) || ts.isEnumMember(p)) && p.name === id) return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isExportSpecifier(p) || ts.isNamespaceExport(p)) return false;
  if (ts.isImportSpecifier(p) && p.propertyName === id) return false;
  if (ts.isJsxAttribute(p) || ts.isJsxOpeningElement(p) || ts.isJsxClosingElement(p) || ts.isJsxSelfClosingElement(p)) return false;
  if (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return false;
  return true;
}

function identEdit(sf: ts.SourceFile, id: ts.Identifier, map: Map<string, string>): IntraEdit | null {
  const nw = map.get(id.text);
  if (nw === undefined || !isValueIdent(id)) return null;
  const pos = id.getStart(sf);
  const base = { line: lineOf(sf, pos), col: colOf(sf, pos), endCol: colOf(sf, pos) + id.text.length };
  const p = id.parent;
  if (ts.isShorthandPropertyAssignment(p)) return { ...base, text: `${id.text}: ${nw}` };
  if (ts.isBindingElement(p) && p.name === id && !p.propertyName && ts.isObjectBindingPattern(p.parent)) return { ...base, text: `${id.text}: ${nw}` };
  if (ts.isImportSpecifier(p) && p.name === id && !p.propertyName) return { ...base, text: `${id.text} as ${nw}` };
  return { ...base, text: nw };
}

function moduleLevelNames(sf: ts.SourceFile): Set<string> {
  const s = new Set<string>();
  const addBinding = (b: ts.BindingName): void => {
    if (ts.isIdentifier(b)) s.add(b.text);
    else b.elements.forEach((e) => !ts.isOmittedExpression(e) && addBinding(e.name));
  };
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) st.declarationList.declarations.forEach((d) => addBinding(d.name));
    else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) s.add(st.name.text);
    else if (ts.isImportDeclaration(st) && st.importClause) {
      const c = st.importClause;
      if (c.name) s.add(c.name.text);
      if (c.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) s.add(c.namedBindings.name.text);
        else c.namedBindings.elements.forEach((e) => s.add(e.name.text));
      }
    }
  }
  return s;
}

function renameWithin(sf: ts.SourceFile, root: ts.Node, map: Map<string, string>, out: IntraEdit[]): void {
  const v = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) {
      const e = identEdit(sf, n, map);
      if (e) out.push(e);
    }
    ts.forEachChild(n, v);
  };
  v(root);
}

function planRenameLocals(sf: ts.SourceFile): IntraEdit[] {
  const top = moduleLevelNames(sf);
  const edits: IntraEdit[] = [];
  let counter = 0;
  const visit = (n: ts.Node): void => {
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)) && n.body) {
      const declared = new Set<string>();
      const addBinding = (b: ts.BindingName): void => {
        if (ts.isIdentifier(b)) declared.add(b.text);
        else b.elements.forEach((e) => !ts.isOmittedExpression(e) && addBinding(e.name));
      };
      const collect = (x: ts.Node): void => {
        if (ts.isParameter(x)) addBinding(x.name);
        if (ts.isVariableDeclaration(x)) addBinding(x.name);
        ts.forEachChild(x, collect);
      };
      collect(n);
      const map = new Map<string, string>();
      for (const name of declared) if (!top.has(name) && name !== 'arguments' && name !== 'this') map.set(name, `v${++counter}_${name}`);
      if (map.size > 0) renameWithin(sf, n, map, edits);
      return; // nested functions are covered by the textual rename above
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return edits;
}

function isRequireCall(e: ts.Expression | undefined): boolean {
  return !!e && ts.isCallExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'require';
}

function planAliasImports(sf: ts.SourceFile): IntraEdit[] {
  const map = new Map<string, string>();
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && isRequireCall(d.initializer)) map.set(d.name.text, `${d.name.text}_al`);
    } else if (ts.isImportDeclaration(st) && st.importClause) {
      const c = st.importClause;
      if (c.name) map.set(c.name.text, `${c.name.text}_al`);
      if (c.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) map.set(c.namedBindings.name.text, `${c.namedBindings.name.text}_al`);
        else c.namedBindings.elements.forEach((e) => map.set(e.name.text, `${e.name.text}_al`));
      }
    }
  }
  const edits: IntraEdit[] = [];
  if (map.size > 0) renameWithin(sf, sf, map, edits);
  return edits;
}

/** String literals that can safely be replaced by an arbitrary expression. */
function replaceableString(n: ts.StringLiteral): boolean {
  const p = n.parent;
  if (!p || isTypePos(n)) return false;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) return false;
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'require') return false;
  if (ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isEnumMember(p) || ts.isBindingElement(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && (p as { name?: ts.Node }).name === n) return false;
  if (ts.isBindingElement(p) && p.propertyName === n) return false;
  if (ts.isJsxAttribute(p)) return false;
  if (ts.isExpressionStatement(p)) return false; // directive
  if (ts.isCaseClause(p) && p.expression !== n) return false;
  return true;
}

const raw = (sf: ts.SourceFile, n: ts.Node): string => sf.text.slice(n.getStart(sf), n.getEnd());

function planSplitStrings(sf: ts.SourceFile): IntraEdit[] {
  const edits: IntraEdit[] = [];
  const v = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) && singleLine(sf, n) && replaceableString(n)) {
      const r = raw(sf, n);
      const q = r[0]!;
      const body = r.slice(1, -1);
      if (body.length >= 4 && !body.includes('\\')) {
        const k = Math.floor(body.length / 2);
        const pos = n.getStart(sf);
        edits.push({ line: lineOf(sf, pos), col: colOf(sf, pos), endCol: colOf(sf, pos) + r.length, text: `(${q}${body.slice(0, k)}${q} + ${q}${body.slice(k)}${q})` });
      }
      return;
    }
    ts.forEachChild(n, v);
  };
  v(sf);
  return edits;
}

const quoteJs = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;

function planTemplateConcat(sf: ts.SourceFile): IntraEdit[] {
  const edits: IntraEdit[] = [];
  const emit = (n: ts.Node, text: string): void => {
    const pos = n.getStart(sf);
    edits.push({ line: lineOf(sf, pos), col: colOf(sf, pos), endCol: colOf(sf, pos) + (n.getEnd() - pos), text });
  };
  const simpleText = (s: string): boolean => !/[`\\\n\r]|\$\{/.test(s);
  const v = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken && singleLine(sf, n)) {
      const operands: ts.Expression[] = [];
      let cur: ts.Expression = n;
      while (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        operands.unshift(cur.right);
        cur = cur.left;
      }
      operands.unshift(cur);
      const first = operands[0]!;
      if (ts.isStringLiteral(first) && operands.every((o) => (ts.isStringLiteral(o) ? simpleText(o.text) : singleLine(sf, o) && !raw(sf, o).includes('`')))) {
        const body = operands.map((o) => (ts.isStringLiteral(o) ? o.text : `\${${raw(sf, o)}}`)).join('');
        emit(n, `\`${body}\``);
        return;
      }
    }
    if (ts.isTemplateExpression(n) && singleLine(sf, n) && !ts.isTaggedTemplateExpression(n.parent)) {
      const parts: string[] = [quoteJs(n.head.text)];
      n.templateSpans.forEach((s) => {
        parts.push(`(${raw(sf, s.expression)})`);
        if (s.literal.text !== '') parts.push(quoteJs(s.literal.text));
      });
      emit(n, parts.join(' + '));
      return;
    }
    ts.forEachChild(n, v);
  };
  v(sf);
  return edits;
}

function planQuotes(sf: ts.SourceFile): IntraEdit[] {
  const edits: IntraEdit[] = [];
  const v = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) && singleLine(sf, n)) {
      const r = raw(sf, n);
      const q = r[0]!;
      const body = r.slice(1, -1);
      const other = q === "'" ? '"' : "'";
      if (!body.includes('\\') && !body.includes(other) && !body.includes(q)) {
        const pos = n.getStart(sf);
        edits.push({ line: lineOf(sf, pos), col: colOf(sf, pos), endCol: colOf(sf, pos) + r.length, text: `${other}${body}${other}` });
      }
    }
    ts.forEachChild(n, v);
  };
  v(sf);
  return edits;
}

function planEncode(sf: ts.SourceFile, sensitiveLines: Set<number>): IntraEdit[] {
  const edits: IntraEdit[] = [];
  let k = 0;
  const v = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) && singleLine(sf, n) && replaceableString(n)) {
      const r = raw(sf, n);
      const body = r.slice(1, -1);
      const pos = n.getStart(sf);
      const line = lineOf(sf, pos);
      if (body.length >= 3 && !body.includes('\\') && /^[\x20-\x7e]+$/.test(body) && !sensitiveLines.has(line)) {
        const useB64 = k++ % 2 === 0;
        const enc = Buffer.from(body, 'utf8').toString(useB64 ? 'base64' : 'hex');
        edits.push({ line, col: colOf(sf, pos), endCol: colOf(sf, pos) + r.length, text: `Buffer.from('${enc}', '${useB64 ? 'base64' : 'hex'}').toString()` });
      }
      return;
    }
    ts.forEachChild(n, v);
  };
  v(sf);
  return edits;
}

export function jsFacts(text: string, lang: Lang, kind: IntraKind | undefined, sensitiveLines: Set<number>): Facts {
  const sf = parseJs(text, lang);
  let edits: IntraEdit[] = [];
  switch (kind) {
    case 'rename-locals': edits = planRenameLocals(sf); break;
    case 'alias-imports': edits = planAliasImports(sf); break;
    case 'split-strings': edits = planSplitStrings(sf); break;
    case 'template-concat': edits = planTemplateConcat(sf); break;
    case 'quotes': edits = planQuotes(sf); break;
    case 'encode-strings': edits = planEncode(sf, sensitiveLines); break;
    default: break;
  }
  return { stmts: collectStmts(sf, text), protectedLines: protectedLines(sf), edits };
}
