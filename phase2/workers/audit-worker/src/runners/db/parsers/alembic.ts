import { cleanIdent, cleanText, lineAt, matchParen, MAX_TYPE } from '../text.js';
import { DB_LIMITS, emptyResult, type ParsedTable, type ParseResult, type SchemaFile } from '../types.js';
import { blankPython } from './django.js';

/**
 * Alembic migration parser (module 04, source 'alembic'). Reads migration scripts as TEXT: Python is never
 * imported or executed (an Alembic script is arbitrary Python; running it would run repository code).
 *
 * Only the body of `def upgrade()` is read. Understood `op.` / `batch_op.` calls: create_table (with
 * sa.Column, PrimaryKeyConstraint, ForeignKeyConstraint, UniqueConstraint), drop_table, rename_table,
 * add_column, drop_column, create_index, create_foreign_key, create_primary_key, create_unique_constraint.
 * `op.execute`, `alter_column` and `drop_constraint` are counted as not parsed (raw SQL or changes we do not
 * apply) and mark the table's keys/indexes uncertain. Column defaults are never captured.
 * Written from Alembic's documented operations API, not verified against every version.
 */

interface Arg {
  no: string; // strings blanked (structure)
  text: string; // single-line strings kept (values)
  at: number; // absolute offset of the argument's first character in the same-length copies
}

/** Top-level arguments of the call whose '(' is at `open` (offsets into the same-length copies). Null if unbalanced. */
function callArgs(no: string, withStr: string, open: number): Arg[] | null {
  const close = matchParen(no, open);
  if (close === -1) return null;
  const inner = no.slice(open + 1, close);
  const out: Arg[] = [];
  let depth = 0;
  let start = 0;
  const push = (end: number) => {
    const raw = inner.slice(start, end);
    const n = raw.trim();
    if (n !== '') {
      const at = open + 1 + start + (raw.length - raw.trimStart().length);
      out.push({ no: n, text: withStr.slice(at, at + n.length), at });
    }
  };
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      push(i);
      start = i + 1;
    }
  }
  push(inner.length);
  return out;
}

const isKw = (a: Arg): boolean => /^[A-Za-z_]\w*\s*=(?!=)/.test(a.no);
const kwName = (a: Arg): string => /^([A-Za-z_]\w*)\s*=/.exec(a.no)?.[1] ?? '';
const kwValue = (a: Arg): string => a.text.slice(a.text.indexOf('=') + 1).trim();

/** A plain string literal's value, or null (f-strings, concatenations, function calls are not literals). */
function strLit(a: Arg | undefined): string | null {
  if (!a) return null;
  const m = /^(['"])([^'"\\\n]*)\1$/.exec(a.text);
  return m ? m[2]! : null;
}

/** List of string literals "['a', 'b']"; `opaque` when something else is inside. */
function strList(a: Arg | undefined, no: string, withStr: string): { items: string[]; opaque: boolean } {
  void no;
  void withStr;
  if (!a || !/^\[/.test(a.no)) return { items: [], opaque: true };
  const inner = a.text.slice(1, a.text.lastIndexOf(']'));
  const items: string[] = [];
  let opaque = false;
  for (const part of inner.split(',')) {
    const p = part.trim();
    if (p === '') continue;
    const m = /^(['"])([^'"\\\n]*)\1$/.exec(p);
    if (m) items.push(cleanIdent(m[2]!).toLowerCase());
    else opaque = true;
  }
  return { items, opaque };
}

function parseColumnCall(args: Arg[], table: ParsedTable): boolean {
  const name = strLit(args[0]);
  if (name === null || name === '') return false;
  const rest = args.slice(1);
  const positional = rest.filter((a) => !isKw(a));
  const kws = rest.filter(isKw);
  const typeArg = positional.find((a) => !/^(?:sa\.|sqlalchemy\.)?ForeignKey\s*\(/.test(a.no));
  const type = typeArg ? cleanText(typeArg.text.replace(/^(?:sa|sqlalchemy)\./, '').replace(/\s+/g, ' '), MAX_TYPE) : 'unspecified';
  const kw = (k: string) => kws.find((a) => kwName(a) === k);
  const pk = /^True$/.test(kw('primary_key') ? kwValue(kw('primary_key')!) : '');
  const nullKw = kw('nullable') ? kwValue(kw('nullable')!) : '';
  const nullable = pk ? false : nullKw === 'False' ? false : nullKw === 'True' ? true : nullKw === '' ? true : null;
  const lname = cleanIdent(name).toLowerCase();
  table.columns = table.columns.filter((c) => c.name.toLowerCase() !== lname);
  table.columns.push({ name: cleanIdent(name), type: type || 'unspecified', nullable, primaryKey: pk });
  if (/^(?:True)$/.test(kw('unique') ? kwValue(kw('unique')!) : '')) table.indexes.push({ columns: [lname], unique: true });
  for (const a of positional) {
    const fk = /^(?:sa\.|sqlalchemy\.)?ForeignKey\s*\(\s*(['"])([^'"\\\n]*)\1/.exec(a.text);
    if (fk) table.foreignKeys.push({ columns: [lname], refTable: cleanIdent(fk[2]!.split('.').slice(0, -1).join('.') || fk[2]!), line: null });
  }
  return true;
}

function newTable(name: string, file: string, line: number): ParsedTable {
  return {
    name: cleanIdent(name),
    kind: 'table',
    source: 'alembic',
    file,
    line,
    columns: [],
    foreignKeys: [],
    indexes: [],
    keysKnown: true,
    indexesUncertain: false,
    mysqlLike: false,
  };
}

function field(text: string, name: string): string | null {
  const m = new RegExp(`^[ \\t]*${name}[ \\t]*(?::[^=\\n]+)?=[ \\t]*(?:(['"])([^'"\\n]*)\\1|None)`, 'm').exec(text);
  return m ? (m[2] ?? null) : null;
}

/**
 * Applies migrations in revision order when the `down_revision` chain is complete and linear; otherwise in path
 * order (branches and merges are not resolved). Exported for tests.
 */
export function orderAlembicFiles(files: SchemaFile[]): SchemaFile[] {
  const byPath = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const info = byPath.map((f) => {
    const w = blankPython(f.content).withStr;
    return { f, rev: field(w, 'revision'), down: field(w, 'down_revision'), multiDown: /^down_revision\s*(?::[^=]+)?=\s*[(\[]/m.test(w) };
  });
  if (info.length < 2 || info.some((i) => i.rev === null || i.multiDown)) return byPath;
  const revs = new Set(info.map((i) => i.rev));
  if (revs.size !== info.length) return byPath;
  const children = new Map<string | null, (typeof info)[number][]>();
  for (const i of info) children.set(i.down, [...(children.get(i.down) ?? []), i]);
  const ordered: SchemaFile[] = [];
  let cur: string | null = null;
  for (let n = 0; n < info.length; n++) {
    const next = children.get(cur);
    if (!next || next.length !== 1) return byPath; // branch, or a missing link
    ordered.push(next[0]!.f);
    cur = next[0]!.rev;
  }
  return ordered;
}

export function parseAlembicFiles(files: SchemaFile[]): ParseResult {
  const res = emptyResult();
  const tables = new Map<string, ParsedTable>();
  const key = (n: string) => cleanIdent(n).toLowerCase();

  for (const file of orderAlembicFiles(files)) {
    const { noStr, withStr } = blankPython(file.content);
    // Only def upgrade(): the body runs until the next line that starts at column 0.
    const up = /^def\s+upgrade\s*\([^)]*\)\s*(?:->[^:]*)?:/m.exec(noStr);
    if (!up) continue;
    const bodyStart = up.index + up[0].length;
    const after = /\n(?=\S)/.exec(noStr.slice(bodyStart));
    const bodyEnd = after ? bodyStart + after.index : noStr.length;
    const body = noStr.slice(bodyStart, bodyEnd);

    let batchTable: string | null = null;
    const re = /\b(op|batch_op|batch)\s*\.\s*([A-Za-z_]\w*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const open = bodyStart + m.index + m[0].length - 1;
      const line = lineAt(noStr, open);
      const isBatch = m[1] !== 'op';
      const fn = m[2]!;
      const args = callArgs(noStr, withStr, open);
      if (!args) {
        res.notParsed++;
        continue;
      }
      if (!isBatch && fn === 'batch_alter_table') {
        batchTable = strLit(args[0]);
        continue;
      }
      // For batch_op calls the table is implicit; shift the argument list so handlers see (table, ...rest).
      const tname = isBatch ? batchTable : strLit(args[0]);
      const rest = isBatch ? args : args.slice(1);
      const t = tname ? tables.get(key(tname)) : undefined;

      switch (fn) {
        case 'create_table': {
          if (!tname) {
            res.notParsed++;
            break;
          }
          const nt = newTable(tname, file.path, line);
          const pkNames: string[] = [];
          for (const a of rest) {
            if (isKw(a)) continue;
            const call = /^(?:sa\.|sqlalchemy\.)?(\w+)\s*\(/.exec(a.no);
            const inner = call ? callArgs(noStr, withStr, a.at + a.no.indexOf('(')) : null;
            if (!call || !inner) {
              nt.keysKnown = false;
              res.notParsed++;
              continue;
            }
            switch (call[1]) {
              case 'Column':
                if (!parseColumnCall(inner, nt)) {
                  nt.keysKnown = false;
                  res.notParsed++;
                }
                break;
              case 'PrimaryKeyConstraint': {
                const cols = inner.filter((x) => !isKw(x)).map((x) => strLit(x));
                if (cols.some((c) => c === null)) nt.keysKnown = false;
                for (const c of cols) if (c !== null) pkNames.push(c.toLowerCase()); // applied after all columns are known
                break;
              }
              case 'ForeignKeyConstraint': {
                const local = strList(inner[0], noStr, withStr);
                const refs = strList(inner[1], noStr, withStr);
                const first = refs.items[0] ?? '';
                if (!local.opaque && !refs.opaque && first.includes('.')) {
                  nt.foreignKeys.push({ columns: local.items, refTable: cleanIdent(first.split('.').slice(0, -1).join('.')), line });
                } else nt.indexesUncertain = true;
                break;
              }
              case 'UniqueConstraint': {
                const cols = inner.filter((x) => !isKw(x)).map((x) => strLit(x));
                if (cols.some((c) => c === null)) nt.indexesUncertain = true;
                nt.indexes.push({ columns: cols.filter((c): c is string => c !== null).map((c) => c.toLowerCase()), unique: true });
                break;
              }
              case 'CheckConstraint':
                break;
              default:
                nt.keysKnown = false;
                nt.indexesUncertain = true;
                res.notParsed++;
            }
          }
          for (const c of nt.columns) {
            if (pkNames.includes(c.name.toLowerCase())) {
              c.primaryKey = true;
              c.nullable = false;
            }
          }
          if (nt.columns.length > DB_LIMITS.maxColumnsPerEntity) {
            nt.columns = nt.columns.slice(0, DB_LIMITS.maxColumnsPerEntity);
            res.truncated = true;
          }
          tables.set(key(tname), nt);
          break;
        }
        case 'drop_table':
          if (tname) tables.delete(key(tname));
          else res.notParsed++;
          break;
        case 'rename_table': {
          const to = strLit(rest[0]);
          if (tname && to && t) {
            tables.delete(key(tname));
            t.name = cleanIdent(to);
            tables.set(key(to), t);
          } else res.notParsed++;
          break;
        }
        case 'add_column':
          if (!t || !rest[0] || !/^(?:sa\.|sqlalchemy\.)?Column\s*\(/.test(rest[0].no)) {
            res.notParsed++;
            break;
          }
          {
            const ca = callArgs(noStr, withStr, rest[0].at + rest[0].no.indexOf('('));
            if (!ca || !parseColumnCall(ca, t)) {
              res.notParsed++;
              t.keysKnown = false;
            }
          }
          break;
        case 'drop_column': {
          const c = strLit(rest[0]);
          if (t && c) t.columns = t.columns.filter((x) => x.name.toLowerCase() !== c.toLowerCase());
          else res.notParsed++;
          break;
        }
        case 'create_index': {
          // op.create_index(name, table, [cols], ...) ; batch: create_index(name, [cols], ...)
          const colsArg = isBatch ? args[1] : args[2];
          const idxTable = isBatch ? batchTable : strLit(args[1]);
          const it = idxTable ? tables.get(key(idxTable)) : undefined;
          const l = strList(colsArg, noStr, withStr);
          const uniq = args.find((a) => isKw(a) && kwName(a) === 'unique');
          if (!it) {
            res.notParsed++;
            break;
          }
          it.indexes.push({ columns: l.items, unique: uniq ? kwValue(uniq) === 'True' : false });
          if (l.opaque) it.indexesUncertain = true;
          break;
        }
        case 'create_foreign_key': {
          // op.create_foreign_key(name, source, referent, local_cols, remote_cols); batch: (name, referent, local, remote)
          const src = isBatch ? batchTable : strLit(args[1]);
          const ref = strLit(isBatch ? args[1] : args[2]);
          const local = strList(isBatch ? args[2] : args[3], noStr, withStr);
          const st = src ? tables.get(key(src)) : undefined;
          if (st && ref && !local.opaque) st.foreignKeys.push({ columns: local.items, refTable: cleanIdent(ref), line });
          else {
            res.notParsed++;
            if (st) st.indexesUncertain = true;
          }
          break;
        }
        case 'create_primary_key': {
          const pt = isBatch ? batchTable : strLit(args[1]);
          const cols = strList(isBatch ? args[1] : args[2], noStr, withStr);
          const pTable = pt ? tables.get(key(pt)) : undefined;
          if (pTable && !cols.opaque) {
            for (const c of pTable.columns) {
              if (cols.items.includes(c.name.toLowerCase())) {
                c.primaryKey = true;
                c.nullable = false;
              }
            }
          } else {
            res.notParsed++;
            if (pTable) pTable.keysKnown = false;
          }
          break;
        }
        case 'create_unique_constraint': {
          const ut = isBatch ? batchTable : strLit(args[1]);
          const cols = strList(isBatch ? args[1] : args[2], noStr, withStr);
          const uTable = ut ? tables.get(key(ut)) : undefined;
          if (uTable) {
            uTable.indexes.push({ columns: cols.items, unique: true });
            if (cols.opaque) uTable.indexesUncertain = true;
          } else res.notParsed++;
          break;
        }
        case 'drop_constraint':
          // May drop the primary key or a unique/foreign constraint: keys become uncertain for that table.
          res.notParsed++;
          if (t) {
            t.keysKnown = false;
            t.indexesUncertain = true;
          }
          break;
        case 'execute':
          // Raw SQL may add or drop keys and indexes on any table defined so far: switch the structural
          // findings off for all of them rather than risk a false "no primary key".
          res.notParsed++;
          for (const x of tables.values()) {
            x.keysKnown = false;
            x.indexesUncertain = true;
          }
          break;
        case 'alter_column':
          res.notParsed++;
          if (t) t.indexesUncertain = true;
          break;
        default:
          break; // drop_index, bulk_insert, get_bind ... do not change what we report
      }
    }
  }
  res.tables = [...tables.values()];
  return res;
}

export function parseAlembic(content: string, file = 'versions/0001_init.py'): ParseResult {
  return parseAlembicFiles([{ path: file, content }]);
}
