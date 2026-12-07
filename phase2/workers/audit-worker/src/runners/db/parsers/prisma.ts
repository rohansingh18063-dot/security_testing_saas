import type { DbRelationDto } from '@audit/shared';
import { cleanIdent, cleanText, lineAt, MAX_TYPE } from '../text.js';
import { DB_LIMITS, emptyResult, type ParsedColumn, type ParsedTable, type ParseResult } from '../types.js';

/**
 * Prisma schema parser (module 04, source 'prisma', kind 'model'). Reads schema.prisma as data.
 *
 * Understood: `model` blocks, scalar/enum fields (optional `?`, list `[]`), `@id`, `@@id([..])`,
 * `@@index/@@unique([..])`, and `@relation(fields: [..])` (one relation per model->model reference that
 * names its foreign key fields). Not captured: defaults (could hold secret literals), `@map`/`@@map` names,
 * `view`, composite `type` and `enum` blocks (enum names are only used to tell scalar fields from relations).
 * Written from Prisma's documented schema syntax, not verified against every Prisma version.
 */

/** Same-length copy with // comments removed and string contents blanked (so braces in strings cannot confuse block matching). */
function blankPrisma(src: string): string {
  const out: string[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') {
        out.push(' ');
        i++;
      }
    } else if (c === '"') {
      out.push('"');
      i++;
      while (i < n && src[i] !== '"' && src[i] !== '\n') {
        if (src[i] === '\\' && i + 1 < n && src[i + 1] !== '\n') {
          out.push(' ', ' ');
          i += 2;
        } else {
          out.push(' ');
          i++;
        }
      }
      if (i < n && src[i] === '"') {
        out.push('"');
        i++;
      }
    } else {
      out.push(c);
      i++;
    }
  }
  return out.join('');
}

interface Block {
  kind: string;
  name: string;
  body: string;
  /** Line of the block keyword. */
  line: number;
  /** Line of the first body line. */
  bodyLine: number;
}

function findBlocks(clean: string): Block[] {
  const blocks: Block[] = [];
  const re = /\b(model|enum|view|type|datasource|generator)\s+([A-Za-z_]\w*)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let end = -1;
    for (let i = open; i < clean.length; i++) {
      if (clean[i] === '{') depth++;
      else if (clean[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) break; // unterminated block: stop, do not guess
    blocks.push({ kind: m[1]!, name: m[2]!, body: clean.slice(open + 1, end), line: lineAt(clean, m.index), bodyLine: lineAt(clean, open + 1) });
    re.lastIndex = end + 1;
  }
  return blocks;
}

const listOf = (s: string): string[] =>
  s
    .split(',')
    .map((x) => cleanIdent(x.replace(/\(.*$/, '')))
    .filter((x) => x !== '');

export function parsePrisma(content: string, file = 'schema.prisma'): ParseResult {
  const res = emptyResult();
  const clean = blankPrisma(content);
  const blocks = findBlocks(clean);
  const modelNames = new Set(blocks.filter((b) => b.kind === 'model').map((b) => b.name));

  for (const b of blocks) {
    if (b.kind !== 'model') continue;
    const columns: ParsedColumn[] = [];
    const relations: DbRelationDto[] = [];
    const indexes: ParsedTable['indexes'] = [];
    const blockPk: string[] = [];
    let keysKnown = true;

    const lines = b.body.split('\n');
    lines.forEach((raw) => {
      const line = raw.trim();
      if (line === '') return;
      if (line.length > 4096) {
        // Bounds the per-line regexes below (a hostile single huge line); the model's keys may be incomplete.
        res.notParsed++;
        keysKnown = false;
        return;
      }
      if (line.startsWith('@@')) {
        const attr = /^@@(\w+)\s*\(\s*\[([^\]]*)\]/.exec(line);
        if (attr) {
          const cols = listOf(attr[2]!);
          if (attr[1] === 'id') blockPk.push(...cols);
          else if (attr[1] === 'index') indexes.push({ columns: cols, unique: false });
          else if (attr[1] === 'unique') indexes.push({ columns: cols, unique: true });
        }
        return;
      }
      // name Type[]? @attr(...) ...   (Unsupported("x") has a parenthesis after the type)
      const f = /^([A-Za-z_]\w*)\s+([A-Za-z_]\w*)(?:\([^)]*\))?(\[\])?(\?)?\s*(.*)$/.exec(line);
      if (!f) {
        // A line that is neither an attribute nor a field we can read: the model's keys may be incomplete.
        res.notParsed++;
        keysKnown = false;
        return;
      }
      const fname = f[1]!;
      const ftype = f[2]!;
      const isList = f[3];
      const isOpt = f[4];
      const attrs = f[5] ?? '';
      if (modelNames.has(ftype)) {
        // Relation field. Only the side that names its foreign key fields yields an edge (the other side repeats it).
        const rel = /@relation\s*\([^)]*\bfields\s*:\s*\[([^\]]*)\]/.exec(attrs);
        if (rel) {
          const via = listOf(rel[1]!);
          relations.push({ from: cleanIdent(b.name), to: cleanIdent(ftype), via: via.length > 0 ? cleanText(via.join(', '), 200) : null });
        }
        return;
      }
      columns.push({
        name: cleanIdent(fname),
        type: cleanText(ftype + (isList ? '[]' : ''), MAX_TYPE),
        nullable: isOpt ? true : false,
        primaryKey: /(^|\s)@id\b/.test(attrs),
      });
    });

    const pkSet = new Set(blockPk.map((x) => x.toLowerCase()));
    for (const c of columns) {
      if (pkSet.has(c.name.toLowerCase())) {
        c.primaryKey = true;
        c.nullable = false;
      }
    }
    // Prisma only tracks indexes you declare; they are recorded but the FK-index finding is SQL-only (see schema.ts).
    res.tables.push({
      name: cleanIdent(b.name),
      kind: 'model',
      source: 'prisma',
      file,
      line: b.line,
      columns: columns.slice(0, DB_LIMITS.maxColumnsPerEntity),
      foreignKeys: [],
      indexes,
      keysKnown,
      indexesUncertain: true,
      mysqlLike: false,
    });
    res.extraRelations.push(...relations);
    if (columns.length > DB_LIMITS.maxColumnsPerEntity) res.truncated = true;
  }
  return res;
}
