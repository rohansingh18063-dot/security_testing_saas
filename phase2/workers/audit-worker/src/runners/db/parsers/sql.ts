import { cleanIdent, cleanText, lineAt, matchParen, MAX_TYPE, splitTopLevel } from '../text.js';
import { DB_LIMITS, emptyResult, type ParsedColumn, type ParsedTable, type ParseResult, type SchemaFile } from '../types.js';

/**
 * Conservative SQL migration parser (module 04, source 'sql_migration').
 *
 * It reads SQL as DATA. Nothing is executed or sent to a database. Understood subset:
 *   CREATE TABLE (columns, inline and table-level PRIMARY KEY / FOREIGN KEY / UNIQUE / MySQL KEY|INDEX),
 *   ALTER TABLE ... ADD [COLUMN], ADD CONSTRAINT/PRIMARY KEY/FOREIGN KEY/UNIQUE, DROP COLUMN,
 *   ALTER COLUMN SET|DROP NOT NULL / TYPE, CREATE [UNIQUE] INDEX, DROP TABLE.
 * Any other CREATE/ALTER/DROP that could change tables is counted in `notParsed` and the affected table is
 * marked "keys/indexes uncertain", which switches the structural findings off for that table. Nothing is guessed.
 *
 * Files are applied in path order (migration folders are normally numbered or timestamped). Column DEFAULT
 * expressions are never kept: they could hold secret literals.
 *
 * Dialect: written against PostgreSQL/SQLite/MySQL syntax as the author knows it; not verified against every
 * dialect. Standard SQL string rules apply (a backslash is NOT an escape character inside '...').
 */

// Quoted identifier or bare word. Brackets ([x]) are not treated as quoting because they clash with array types.
const IDENT = String.raw`(?:"[^"]*"|\x60[^\x60]*\x60|[A-Za-z_][\w$]*)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT})*`;

/** Table key: last name segment, lower-cased and unquoted (schemas are ignored; collisions across schemas are accepted). */
function tableKey(qname: string): string {
  const parts = qname.match(new RegExp(IDENT, 'g')) ?? [];
  const last = parts[parts.length - 1] ?? qname;
  return cleanIdent(last).toLowerCase();
}

function displayName(qname: string): string {
  const parts = qname.match(new RegExp(IDENT, 'g')) ?? [];
  return parts.map(cleanIdent).join('.') || cleanIdent(qname);
}

/**
 * Same-length copy of `sql` with comments, string contents and dollar-quoted bodies blanked (newlines kept,
 * so offsets and line numbers still match the original). Characters that would break statement/column
 * splitting inside quoted identifiers are replaced by '_'.
 */
export function blankSql(sql: string): string {
  const out: string[] = [];
  const n = sql.length;
  let i = 0;
  const blank = (c: string) => (c === '\n' || c === '\r' ? c : ' ');
  while (i < n) {
    const c = sql[i]!;
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') {
        out.push(' ');
        i++;
      }
    } else if (c === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        out.push(blank(sql[i]!));
        i++;
      }
      if (i < n) {
        out.push(' ', ' ');
        i += 2;
      }
    } else if (c === "'") {
      out.push("'");
      i++;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out.push(' ', ' ');
            i += 2;
            continue;
          }
          break;
        }
        out.push(blank(sql[i]!));
        i++;
      }
      if (i < n) {
        out.push("'");
        i++;
      }
    } else if (c === '"' || c === '`') {
      out.push(c);
      i++;
      while (i < n && sql[i] !== c) {
        const ch = sql[i]!;
        out.push(ch === ';' || ch === ',' || ch === '(' || ch === ')' || ch === '\n' || ch === '\r' ? '_' : ch);
        i++;
      }
      if (i < n) {
        out.push(c);
        i++;
      }
    } else if (c === '$') {
      // Dollar quoting: $$ ... $$ or $tag$ ... $tag$. '$1' style parameters start with a digit and do not match.
      const m = /^\$([A-Za-z_][A-Za-z_0-9]*)?\$/.exec(sql.slice(i, i + 70));
      if (m) {
        const tag = m[0];
        const close = sql.indexOf(tag, i + tag.length);
        const end = close === -1 ? n : close + tag.length;
        out.push(tag);
        for (let k = i + tag.length; k < end - (close === -1 ? 0 : tag.length); k++) out.push(blank(sql[k]!));
        if (close !== -1) out.push(tag);
        i = end;
      } else {
        out.push(c);
        i++;
      }
    } else {
      out.push(c);
      i++;
    }
  }
  return out.join('');
}

export interface SqlStatement {
  text: string;
  line: number;
}

/** Splits already-blanked SQL on top-level ';'. Stops at the statement cap (reports truncation). */
export function splitStatements(clean: string, maxStatements: number = DB_LIMITS.maxSqlStatements): { statements: SqlStatement[]; truncated: boolean } {
  const statements: SqlStatement[] = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const raw = clean.slice(start, end);
    // Whitespace runs (also what comments/strings were blanked to) collapse to one space: the keyword regexes
    // below use \s+ and would otherwise go quadratic on a hostile multi-megabyte run of spaces.
    const text = raw.trim().replace(/\s+/g, ' ');
    if (text.length > 0) {
      const lead = raw.length - raw.trimStart().length;
      statements.push({ text, line: lineAt(clean, start + lead) });
    }
  };
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) {
      push(i);
      start = i + 1;
      if (statements.length >= maxStatements) return { statements, truncated: true };
    }
  }
  push(clean.length);
  return { statements: statements.slice(0, maxStatements), truncated: statements.length > maxStatements };
}

interface IndexCols {
  cols: string[];
  opaque: boolean;
}

/** Index/key column list "(a, b DESC, lower(c))". An expression makes the list `opaque` (not fully known). */
function parseIndexCols(inner: string): IndexCols {
  const cols: string[] = [];
  let opaque = false;
  for (const item of splitTopLevel(inner)) {
    const m = new RegExp(`^\\s*(${IDENT})\\s*([\\s\\S]*)$`).exec(item);
    if (!m) {
      if (item.trim() !== '') opaque = true;
      continue;
    }
    const rest = m[2]!.trim();
    // "col(20)" is a MySQL prefix length; "lower(col)" is an expression index.
    if (rest.startsWith('(') && !/^\(\s*\d+\s*\)/.test(rest)) {
      opaque = true;
      continue;
    }
    cols.push(cleanIdent(m[1]!).toLowerCase());
  }
  return { cols, opaque };
}

function parenGroup(text: string, from: number): { inner: string; end: number } | null {
  const open = text.indexOf('(', from);
  if (open === -1) return null;
  const close = matchParen(text, open, text.length); // statement-bounded, so linear
  if (close === -1) return null;
  return { inner: text.slice(open + 1, close), end: close + 1 };
}

const COLUMN_STOP = /\b(not\s+null|null|default|primary\s+key|references|unique|check|constraint|generated|collate|auto_increment|autoincrement|identity|comment|on\s+update)\b/i;

function parseColumnDef(item: string, table: ParsedTable, line: number): boolean {
  const m = new RegExp(`^\\s*(${IDENT})\\s*([\\s\\S]*)$`).exec(item);
  if (!m) return false;
  const name = cleanIdent(m[1]!);
  if (name === '') return false;
  const rest = m[2]!;
  const stop = COLUMN_STOP.exec(rest);
  const type = cleanText((stop ? rest.slice(0, stop.index) : rest).replace(/\s+/g, ' '), MAX_TYPE) || 'unspecified';
  const pk = /\bprimary\s+key\b/i.test(rest);
  const serial = /^(?:small|big)?serial\d*$/i.test(type) || /\bidentity\b/i.test(rest);
  const notNull = /\bnot\s+null\b/i.test(rest);
  const col: ParsedColumn = { name, type, nullable: pk || serial || notNull ? false : true, primaryKey: pk };
  table.columns = table.columns.filter((c) => c.name.toLowerCase() !== name.toLowerCase());
  table.columns.push(col);

  const lname = name.toLowerCase();
  const ref = new RegExp(`\\breferences\\s+(${QNAME})\\s*(?:\\(([^)]*)\\))?`, 'i').exec(rest);
  if (ref) table.foreignKeys.push({ columns: [lname], refTable: displayName(ref[1]!), line });
  if (/\bunique\b/i.test(rest)) table.indexes.push({ columns: [lname], unique: true });
  return true;
}

function markPk(table: ParsedTable, cols: string[]): void {
  const set = new Set(cols);
  for (const c of table.columns) {
    if (set.has(c.name.toLowerCase())) {
      c.primaryKey = true;
      c.nullable = false;
    }
  }
}

/**
 * Table-level constraint / key. Returns true when the text was a constraint (understood or deliberately ignored),
 * false when it is not a constraint at all (so the caller treats it as a column definition).
 */
function applyTableConstraint(item: string, table: ParsedTable, line: number): boolean {
  let t = item.trim().replace(/\s+/g, ' ');
  const cm = new RegExp(`^constraint\\s+${IDENT}\\s+`, 'i').exec(t);
  if (cm) t = t.slice(cm[0].length);
  const lower = t.toLowerCase();

  if (/^primary key\b/.test(lower)) {
    const g = parenGroup(t, 0);
    if (g) {
      const { cols } = parseIndexCols(g.inner);
      markPk(table, cols);
    } else table.keysKnown = false;
    return true;
  }
  if (/^foreign key\b/.test(lower)) {
    const g = parenGroup(t, 0);
    const ref = new RegExp(`\\breferences\\s+(${QNAME})`, 'i').exec(t);
    if (g && ref) table.foreignKeys.push({ columns: parseIndexCols(g.inner).cols, refTable: displayName(ref[1]!), line });
    else table.indexesUncertain = true;
    return true;
  }
  if (/^unique\b/.test(lower)) {
    const g = parenGroup(t, 0);
    if (g) {
      const p = parseIndexCols(g.inner);
      table.indexes.push({ columns: p.cols, unique: true });
      if (p.opaque) table.indexesUncertain = true;
    } else table.indexesUncertain = true;
    return true;
  }
  if (new RegExp(`^(?:key|index)\\s+(?:${IDENT}\\s*)?\\(`, 'i').test(t)) {
    // MySQL inline "KEY name (cols)". A column that is merely NAMED key/index ("key varchar(255)") has a purely
    // numeric parenthesis (a length) and falls through to the column parser.
    const g = parenGroup(t, 0);
    if (g && !/^\s*\d+(?:\s*,\s*\d+)?\s*$/.test(g.inner)) {
      table.indexes.push({ columns: parseIndexCols(g.inner).cols, unique: false });
      table.mysqlLike = true;
      return true;
    }
  }
  if (/^(?:fulltext|spatial)\s+(?:key|index)\b/.test(lower)) {
    table.mysqlLike = true;
    return true;
  }
  if (/^(?:check|exclude)\b/.test(lower)) return true; // not relevant to the structure we report
  if (/^like\b/.test(lower)) {
    // CREATE TABLE ... (LIKE other): columns and keys come from elsewhere.
    table.keysKnown = false;
    table.indexesUncertain = true;
    return true;
  }
  return false;
}

function newTable(name: string, file: string, line: number, mysqlLike: boolean): ParsedTable {
  return {
    name,
    kind: 'table',
    source: 'sql_migration',
    file,
    line,
    columns: [],
    foreignKeys: [],
    indexes: [],
    keysKnown: true,
    indexesUncertain: false,
    mysqlLike,
  };
}

// Kinds of CREATE/ALTER/DROP that cannot change a table's columns or keys: silently ignored (not counted).
const HARMLESS_OBJECT =
  /^(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+|recursive\s+|unique\s+)?(?:extension|function|procedure|trigger|view|materialized|type|sequence|schema|role|user|policy|domain|rule|aggregate|operator|collation|language|publication|subscription|event|database|tablespace|cast|text|server|default|group|statistics|conversion)\b/i;
// Dropping/renaming an index never creates a false "no index" finding (we would only keep a stale index), so it is not counted.
const INDEX_ONLY_CHANGE = /^(?:drop|alter)\s+index\b/i;

/** Parses one or more SQL files (applied in path order) into tables. */
export function parseSqlFiles(files: SchemaFile[]): ParseResult {
  const res = emptyResult();
  const tables = new Map<string, ParsedTable>();
  const ordered = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const f of ordered) {
    const clean = blankSql(f.content);
    // MySQL cues: InnoDB creates an index for foreign key columns on its own (to the author's knowledge), so the
    // "foreign key without index" check must not fire for MySQL-style files.
    const mysqlFile = /\bengine\s*=|\bauto_increment\b|`/i.test(clean);
    const { statements, truncated } = splitStatements(clean);
    if (truncated) res.truncated = true;
    for (const st of statements) applyStatement(st, f.path, mysqlFile, tables, res);
  }
  res.tables = [...tables.values()];
  return res;
}

export function parseSql(content: string, file = 'schema.sql'): ParseResult {
  return parseSqlFiles([{ path: file, content }]);
}

function applyStatement(st: SqlStatement, file: string, mysqlFile: boolean, tables: Map<string, ParsedTable>, res: ParseResult): void {
  const text = st.text;

  // ---- CREATE TABLE
  const ct = new RegExp(
    `^create\\s+(?:or\\s+replace\\s+)?(?:(?:global\\s+|local\\s+)?(temp(?:orary)?)\\s+|unlogged\\s+)?table\\s+(if\\s+not\\s+exists\\s+)?(${QNAME})`,
    'i',
  ).exec(text);
  if (ct) {
    if (ct[1]) return; // temporary tables are not part of the persistent schema
    const body = parenGroup(text, ct[0].length);
    const between = body ? text.slice(ct[0].length, text.indexOf('(', ct[0].length)).trim() : '';
    if (!body || between !== '') {
      res.notParsed++; // CREATE TABLE ... AS SELECT / PARTITION OF / unreadable body
      return;
    }
    const key = tableKey(ct[3]!);
    if (key === '') {
      res.notParsed++;
      return;
    }
    if (ct[2] && tables.has(key)) return; // IF NOT EXISTS on a known table is a no-op
    const t = newTable(displayName(ct[3]!), file, st.line, mysqlFile);
    for (const item of splitTopLevel(body.inner)) {
      if (item.trim() === '') continue;
      if (applyTableConstraint(item, t, st.line)) continue;
      if (!parseColumnDef(item, t, st.line)) {
        t.keysKnown = false;
        res.notParsed++;
      }
    }
    if (/\b(?:engine|auto_increment)\s*=/i.test(text.slice(body.end))) t.mysqlLike = true;
    if (t.columns.length > DB_LIMITS.maxColumnsPerEntity) {
      t.columns = t.columns.slice(0, DB_LIMITS.maxColumnsPerEntity);
      res.truncated = true;
    }
    tables.set(key, t);
    return;
  }

  // ---- DROP TABLE
  const dt = /^drop\s+table\s+(?:if\s+exists\s+)?([\s\S]+?)(?:\s+(?:cascade|restrict))?$/i.exec(text);
  if (dt) {
    for (const name of splitTopLevel(dt[1]!)) tables.delete(tableKey(name.trim()));
    return;
  }

  // ---- ALTER TABLE
  const at = new RegExp(`^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(${QNAME})\\s+([\\s\\S]*)$`, 'i').exec(text);
  if (at) {
    const t = tables.get(tableKey(at[1]!));
    if (!t) {
      res.notParsed++; // table defined elsewhere (or not understood): cannot apply
      return;
    }
    for (const raw of splitTopLevel(at[2]!)) applyAlterAction(raw.trim(), t, st.line, res);
    return;
  }

  // ---- CREATE INDEX
  const ci = new RegExp(
    `^create\\s+(unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?(?:${IDENT}\\s+)?on\\s+(?:only\\s+)?(${QNAME})\\s*(?:using\\s+\\w+\\s*)?`,
    'i',
  ).exec(text);
  if (ci) {
    const g = parenGroup(text, ci[0].length);
    const t = tables.get(tableKey(ci[2]!));
    if (!g || !t || text.slice(ci[0].length, text.indexOf('(', ci[0].length)).trim() !== '') {
      res.notParsed++;
      if (t) t.indexesUncertain = true;
      return;
    }
    const p = parseIndexCols(g.inner);
    // A partial index (WHERE ...) is counted as an index: that can only hide a finding, never create a false one.
    t.indexes.push({ columns: p.cols, unique: Boolean(ci[1]) });
    if (p.opaque) t.indexesUncertain = true;
    return;
  }

  if (HARMLESS_OBJECT.test(text) || INDEX_ONLY_CHANGE.test(text)) return;
  if (/^(?:create|alter|drop|rename|truncate)\b/i.test(text)) res.notParsed++;
}

function applyAlterAction(action: string, t: ParsedTable, line: number, res: ParseResult): void {
  const lower = action.toLowerCase();
  if (action === '') return;

  if (/^add\b/.test(lower)) {
    let rest = action.slice(3).trim().replace(/\s+not\s+valid\s*$/i, '');
    if (applyTableConstraint(rest, t, line)) return;
    rest = rest.replace(/^column\s+/i, '').replace(/^if\s+not\s+exists\s+/i, '');
    if (parseColumnDef(rest, t, line)) return;
  } else if (/^drop\s+column\b/.test(lower)) {
    const m = new RegExp(`^drop\\s+column\\s+(?:if\\s+exists\\s+)?(${IDENT})`, 'i').exec(action);
    if (m) {
      const n = cleanIdent(m[1]!).toLowerCase();
      t.columns = t.columns.filter((c) => c.name.toLowerCase() !== n);
      t.foreignKeys = t.foreignKeys.filter((f) => !f.columns.includes(n));
      return;
    }
  } else if (/^alter\s+(?:column\s+)?/.test(lower)) {
    const m = new RegExp(`^alter\\s+(?:column\\s+)?(${IDENT})\\s+([\\s\\S]*)$`, 'i').exec(action);
    if (m) {
      const n = cleanIdent(m[1]!).toLowerCase();
      const col = t.columns.find((c) => c.name.toLowerCase() === n);
      const op = m[2]!.trim().toLowerCase();
      if (col && /^set\s+not\s+null$/.test(op)) {
        col.nullable = false;
        return;
      }
      if (col && /^drop\s+not\s+null$/.test(op)) {
        col.nullable = col.primaryKey ? false : true;
        return;
      }
      if (/^(?:set\s+default|drop\s+default|drop\s+identity|set\s+statistics|set\s+storage)\b/.test(op)) return;
      const ty = /^(?:set\s+data\s+)?type\s+([\s\S]+?)(?:\s+using\b[\s\S]*)?$/i.exec(m[2]!.trim());
      if (col && ty) {
        col.type = cleanText(ty[1]!.replace(/\s+/g, ' '), MAX_TYPE) || col.type;
        return;
      }
    }
  } else if (/^(?:owner\s+to|(?:enable|disable|force|no\s+force)\s+(?:row\s+level\s+security|trigger|rule)|replica\s+identity|validate\s+constraint|cluster\s+on|set\s+(?:tablespace|schema|\(|without|logged|unlogged))/.test(lower)) {
    return; // changes neither columns nor keys
  }

  // Anything else (RENAME, DROP CONSTRAINT, MySQL MODIFY/CHANGE, ...): not understood. Be honest, switch the
  // structural findings off for this table.
  res.notParsed++;
  t.keysKnown = false;
  t.indexesUncertain = true;
}
