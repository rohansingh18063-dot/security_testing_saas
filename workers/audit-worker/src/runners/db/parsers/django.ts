import type { DbRelationDto } from '@audit/shared';
import { cleanIdent, cleanText, matchParen, MAX_TYPE, splitTopLevel } from '../text.js';
import { DB_LIMITS, emptyResult, type ParsedColumn, type ParseResult } from '../types.js';

/**
 * Django models parser (module 04, source 'django', kind 'model'). Reads models.py as TEXT: Python is never
 * imported or executed.
 *
 * Understood: `class X(models.Model)` (and classes inheriting from another model class in the same file),
 * field assignments `name = models.CharField(...)`, `null=True`, `primary_key=True`, ForeignKey / OneToOneField
 * (column `<name>_id`, relation edge) and ManyToManyField (relation edge, no column). Abstract and proxy models
 * (Meta.abstract / Meta.proxy) are skipped because they create no table. A model without an explicit primary key
 * gets the implicit `id` column Django adds (the exact type, AutoField or BigAutoField, depends on project
 * settings, so it is labelled implicit). Defaults and choices are never captured.
 * Not parsed: Django migration files (the models are the source of truth), models built dynamically, inheritance
 * from classes in other files (the model is kept, its keys are marked uncertain).
 * Written from Django's documented model API, not verified against every version.
 */

/**
 * Two same-length copies of the source. `noStr`: comments and ALL string contents blanked (safe for
 * parenthesis matching). `withStr`: comments and triple-quoted contents blanked, single-line strings kept
 * (needed for the "app.Model" target of a ForeignKey).
 */
export function blankPython(src: string): { noStr: string; withStr: string } {
  const a: string[] = [];
  const b: string[] = [];
  const n = src.length;
  let i = 0;
  const keep = (c: string) => (c === '\n' || c === '\r' ? c : ' ');
  while (i < n) {
    const c = src[i]!;
    if (c === '#') {
      while (i < n && src[i] !== '\n') {
        a.push(' ');
        b.push(' ');
        i++;
      }
    } else if (c === '"' || c === "'") {
      const triple = src.startsWith(c.repeat(3), i);
      const q = triple ? c.repeat(3) : c;
      a.push(...q);
      b.push(...q);
      i += q.length;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          a.push(' ', keep(src[i + 1]!));
          b.push(triple ? ' ' : src[i]!, triple ? keep(src[i + 1]!) : src[i + 1]!);
          i += 2;
          continue;
        }
        if (src.startsWith(q, i)) break;
        if (!triple && src[i] === '\n') break; // unterminated single-line string: stop at the line end
        a.push(keep(src[i]!));
        b.push(triple ? keep(src[i]!) : src[i]!);
        i++;
      }
      if (src.startsWith(q, i)) {
        a.push(...q);
        b.push(...q);
        i += q.length;
      }
    } else {
      a.push(c);
      b.push(c);
      i++;
    }
  }
  return { noStr: a.join(''), withStr: b.join('') };
}

interface RawModel {
  name: string;
  bases: string[];
  line: number;
  columns: ParsedColumn[];
  relations: DbRelationDto[];
  abstract: boolean;
  proxy: boolean;
  unmanaged: boolean;
  hasExplicitPk: boolean;
}

const RELATION_FIELDS = new Set(['ForeignKey', 'OneToOneField', 'ManyToManyField']);
const modelLike = (base: string): boolean => base === 'Model' || base.endsWith('.Model');

/** Target model name from the first positional argument or `to=`. */
function relationTarget(argsWithStr: string, selfName: string): string {
  const parts = splitTopLevel(argsWithStr);
  let target = parts.find((p) => /^\s*to\s*=/.test(p))?.replace(/^\s*to\s*=/, '') ?? parts.find((p) => !/^\s*\w+\s*=/.test(p) && p.trim() !== '');
  target = (target ?? '').trim();
  if (target === '') return '';
  target = target.replace(/^['"]|['"]$/g, '');
  if (target === 'self') return selfName;
  return cleanIdent(target.split('.').pop() ?? '');
}

export function parseDjangoModels(content: string, file = 'models.py'): ParseResult {
  const res = emptyResult();
  const { noStr, withStr } = blankPython(content);
  const lines = noStr.split('\n');
  const wLines = withStr.split('\n');

  // Offsets of each line start, to slice multi-line calls out of both copies.
  const starts: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    off += l.length + 1;
  }

  const raw: RawModel[] = [];
  for (let li = 0; li < lines.length; li++) {
    const head = /^class\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/.exec(lines[li]!);
    if (!head) continue;
    // Body = following lines until the next top-level statement.
    let end = li + 1;
    while (end < lines.length && (lines[end]!.trim() === '' || /^\s/.test(lines[end]!))) end++;
    const bases = splitTopLevel(head[2]!).map((s) => s.trim().replace(/\s+/g, '')).filter((s) => s !== '');
    const m: RawModel = {
      name: head[1]!,
      bases,
      line: li + 1,
      columns: [],
      relations: [],
      abstract: false,
      proxy: false,
      unmanaged: false,
      hasExplicitPk: false,
    };

    // Indent of the class body = indent of its first non-blank line.
    let bodyIndent = -1;
    for (let k = li + 1; k < end; k++) {
      if (lines[k]!.trim() !== '') {
        bodyIndent = /^\s*/.exec(lines[k]!)![0].length;
        break;
      }
    }
    if (bodyIndent < 0) continue;

    for (let k = li + 1; k < end; k++) {
      const line = lines[k]!;
      if (line.trim() === '') continue;
      const indent = /^\s*/.exec(line)![0].length;
      if (indent > bodyIndent) {
        // Inside Meta (or a multi-line call already consumed): only Meta flags matter.
        if (/^\s*abstract\s*=\s*True\b/.test(line)) m.abstract = true;
        if (/^\s*proxy\s*=\s*True\b/.test(line)) m.proxy = true;
        if (/^\s*managed\s*=\s*False\b/.test(line)) m.unmanaged = true;
        continue;
      }
      const f = /^\s*([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)\s*\(/.exec(wLines[k]!);
      if (!f) continue;
      const fname = f[1]!;
      const callee = f[2]!;
      if (!callee.endsWith('Field') && !RELATION_FIELDS.has(callee)) continue;

      // Call arguments: from this line's '(' to its matching ')' (may span lines). Bounded by the file length.
      const open = starts[k]! + line.indexOf('(', line.indexOf('=') + 1);
      const close = matchParen(noStr, open);
      if (close === -1) {
        res.notParsed++;
        continue;
      }
      const argsNo = noStr.slice(open + 1, close);
      const argsWith = withStr.slice(open + 1, close);
      const isNull = /\bnull\s*=\s*True\b/.test(argsNo);
      const isPk = /\bprimary_key\s*=\s*True\b/.test(argsNo);
      if (isPk) m.hasExplicitPk = true;

      if (callee === 'ManyToManyField') {
        const to = relationTarget(argsWith, m.name);
        if (to) m.relations.push({ from: m.name, to, via: cleanIdent(fname) });
        continue;
      }
      if (callee === 'ForeignKey' || callee === 'OneToOneField') {
        const to = relationTarget(argsWith, m.name);
        if (to) m.relations.push({ from: m.name, to, via: `${cleanIdent(fname)}_id` });
        m.columns.push({ name: `${cleanIdent(fname)}_id`, type: callee, nullable: isPk ? false : isNull, primaryKey: isPk });
        continue;
      }
      m.columns.push({ name: cleanIdent(fname), type: cleanText(callee, MAX_TYPE), nullable: isPk ? false : isNull, primaryKey: isPk });
    }
    raw.push(m);
    li = end - 1;
  }

  const byName = new Map(raw.map((m) => [m.name, m]));

  /** A class is a model when a base is Model-like or a local model. Returns inherited columns/relations too. */
  // Work budget: a hostile file can declare layered classes with hundreds of bases each (branching^6 recursion).
  let budget = 20_000;
  const resolve = (m: RawModel, depth: number, seen: Set<string>): { isModel: boolean; opaqueBase: boolean; columns: ParsedColumn[]; relations: DbRelationDto[]; explicitPk: boolean } => {
    let isModel = m.bases.some(modelLike);
    let opaque = false;
    let columns: ParsedColumn[] = [];
    let relations: DbRelationDto[] = [];
    let explicitPk = false;
    if (--budget < 0) return { isModel, opaqueBase: true, columns, relations, explicitPk };
    if (depth < 6) {
      for (const b of m.bases) {
        if (modelLike(b)) continue;
        const parent = byName.get(b);
        if (parent && !seen.has(parent.name)) {
          const r = resolve(parent, depth + 1, new Set([...seen, m.name]));
          if (r.isModel) {
            isModel = true;
            columns = columns.concat(r.columns, parent.columns);
            relations = relations.concat(r.relations, parent.relations.map((x) => ({ ...x, from: m.name })));
            explicitPk ||= r.explicitPk || parent.hasExplicitPk;
          }
          opaque ||= r.opaqueBase;
        } else if (!parent) opaque = true; // base defined in another file: unknown fields and keys
      }
    }
    // Keep intermediate arrays bounded (the final table is capped at maxColumnsPerEntity anyway).
    return { isModel, opaqueBase: opaque, columns: columns.slice(0, 1000), relations: relations.slice(0, 1000), explicitPk };
  };

  for (const m of raw) {
    if (m.abstract || m.proxy) continue;
    const r = resolve(m, 0, new Set());
    if (!r.isModel) continue;
    const own = [...r.columns, ...m.columns];
    const hasPk = m.hasExplicitPk || r.explicitPk;
    const columns = hasPk ? own : [{ name: 'id', type: 'AutoField (implicit)', nullable: false, primaryKey: true }, ...own];
    res.tables.push({
      name: cleanIdent(m.name),
      kind: 'model',
      source: 'django',
      file,
      line: m.line,
      columns: columns.slice(0, DB_LIMITS.maxColumnsPerEntity),
      foreignKeys: [],
      indexes: [],
      keysKnown: !m.unmanaged && !r.opaqueBase,
      indexesUncertain: true,
      mysqlLike: false,
    });
    if (columns.length > DB_LIMITS.maxColumnsPerEntity) res.truncated = true;
    res.extraRelations.push(...r.relations, ...m.relations);
  }
  return res;
}
