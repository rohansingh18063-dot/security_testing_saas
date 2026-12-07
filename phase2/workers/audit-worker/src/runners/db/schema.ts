import type { DbEntityDto, DbRelationDto, NormalizedFinding } from '@audit/shared';
import { cleanText, safeIdentForText } from './text.js';
import { DB_LIMITS, type DbSource, type ParsedTable, type ParseResult } from './types.js';

/**
 * Merges parser output into the DbSchemaResponse-like data the internal endpoint stores, and derives the few
 * structural-risk findings module 04 is allowed to report. Everything here is static analysis of repository
 * files: no database is contacted, nothing is executed.
 */

export const DB_SCANNER = 'static-schema-parser';
export const RULE_NO_PK = 'db-table-without-primary-key';
export const RULE_FK_NO_INDEX = 'db-foreign-key-without-index';

export interface AssembledSchema {
  entities: DbEntityDto[];
  relations: DbRelationDto[];
  /** Sorted distinct sources that produced at least one entity. */
  sources: DbSource[];
  /** True when any cap was hit (entities, relations, columns or a parser input cap). */
  truncated: boolean;
  findings: NormalizedFinding[];
  /** True when more findings existed than DB_LIMITS.maxFindings. */
  findingsTruncated: boolean;
  /** Schema-changing statements seen but not understood, summed over all parsers. */
  notParsed: number;
}

function entityKey(t: ParsedTable): string {
  return `${t.source}\u0000${t.name.toLowerCase()}\u0000${t.file}`;
}

/** Does an index, or the primary key, cover the foreign key columns (leading-column rule, set-based)? */
function fkIsIndexed(t: ParsedTable, fkCols: string[]): boolean {
  const want = new Set(fkCols.map((c) => c.toLowerCase()));
  const pk = t.columns.filter((c) => c.primaryKey).map((c) => c.name.toLowerCase());
  // The primary key column ORDER is not kept, so any overlap of the FK with the PK counts as covered. That can only
  // hide a finding, never create a wrong one.
  if (pk.length > 0 && [...want].every((c) => pk.includes(c))) return true;
  return t.indexes.some((ix) => {
    const lead = ix.columns.slice(0, want.size).map((c) => c.toLowerCase());
    return lead.length === want.size && lead.every((c) => want.has(c));
  });
}

export function deriveFindings(tables: ParsedTable[], scannerVersion: string): { findings: NormalizedFinding[]; truncated: boolean } {
  const findings: NormalizedFinding[] = [];
  let truncated = false;
  const add = (f: NormalizedFinding) => {
    if (findings.length >= DB_LIMITS.maxFindings) truncated = true;
    else findings.push(f);
  };

  for (const t of tables) {
    const shown = safeIdentForText(t.name);

    // 1. No primary key. Only when the parser fully understood the table's keys and saw at least one column.
    if (t.keysKnown && t.columns.length > 0 && !t.columns.some((c) => c.primaryKey)) {
      add({
        scanner: DB_SCANNER,
        scannerVersion,
        ruleId: RULE_NO_PK,
        moduleId: '04',
        title: 'Table has no primary key (static check)',
        description:
          `Static check of schema files only. "${shown}" is defined without a primary key, and no statement this check could read adds one. ` +
          'A primary key gives every row a unique identity; without one, updates, replication and some tools can misbehave. ' +
          'Statements this check could not read may change this result.',
        severity: 'low',
        confidence: 'likely',
        file: t.file,
        line: t.line,
      });
    }

    // 2. Foreign key column without an index. SQL migrations only, because only there are all CREATE INDEX statements
    //    visible; ORM models may add indexes automatically (Django does for ForeignKey) or in places we do not read.
    //    MySQL/InnoDB is excluded (it creates an index for foreign key columns on its own, to the author's knowledge).
    if (t.source === 'sql_migration' && !t.mysqlLike && !t.indexesUncertain) {
      for (const fk of t.foreignKeys) {
        if (fk.columns.length === 0 || fkIsIndexed(t, fk.columns)) continue;
        add({
          scanner: DB_SCANNER,
          scannerVersion,
          ruleId: RULE_FK_NO_INDEX,
          moduleId: '04',
          title: 'Foreign key column without an index (static check)',
          description:
            `Static check of SQL migration files only. In "${shown}", the foreign key column "${safeIdentForText(fk.columns.join('_'))}" has no index that this check could find. ` +
            'Without an index, deleting or joining on the referenced rows can become slow as the table grows. ' +
            'An index created outside the migration files, or by a statement this check could not read, is not visible here.',
          severity: 'info',
          confidence: 'potential',
          file: t.file,
          line: fk.line ?? t.line,
        });
      }
    }
  }
  return { findings, truncated };
}

export function assembleSchema(results: ParseResult[], scannerVersion: string): AssembledSchema {
  let truncated = results.some((r) => r.truncated);
  let notParsed = 0;
  const seen = new Set<string>();
  const tables: ParsedTable[] = [];
  for (const r of results) {
    notParsed += r.notParsed;
    for (const t of r.tables) {
      const k = entityKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      if (tables.length >= DB_LIMITS.maxEntities) {
        truncated = true;
        continue;
      }
      tables.push(t);
    }
  }

  // Build the DTOs within the ingest schema's bounds (names non-empty, columns JSON <= 200 KB per entity, entities
  // JSON <= 15 MB in total). Hitting a bound drops data and sets `truncated`; it never makes the whole POST fail.
  const entities: DbEntityDto[] = [];
  let entitiesBytes = 0;
  for (const t of tables) {
    const name = cleanText(t.name, 128);
    if (name === '') continue;
    let columns = t.columns
      .slice(0, DB_LIMITS.maxColumnsPerEntity)
      .map((c) => ({ name: cleanText(c.name, 128), type: cleanText(c.type, 64), nullable: c.nullable, primaryKey: c.primaryKey }))
      .filter((c) => c.name !== '');
    while (columns.length > 0 && JSON.stringify(columns).length > DB_LIMITS.maxColumnsJsonBytes) {
      columns = columns.slice(0, Math.floor(columns.length / 2));
      truncated = true;
    }
    const dto: DbEntityDto = { name, kind: t.kind, source: t.source, columns, file: t.file };
    const size = JSON.stringify(dto).length + 1;
    if (entitiesBytes + size > DB_LIMITS.maxEntitiesJsonBytes) {
      truncated = true;
      continue;
    }
    entitiesBytes += size;
    entities.push(dto);
  }

  const relSeen = new Set<string>();
  const relations: DbRelationDto[] = [];
  const addRel = (r: DbRelationDto) => {
    const from = cleanText(r.from, 128);
    const to = cleanText(r.to, 128);
    if (from === '' || to === '') return;
    const via = r.via === null ? null : cleanText(r.via, 200) || null;
    const k = `${from}\u0000${to}\u0000${via ?? ''}`;
    if (relSeen.has(k)) return;
    relSeen.add(k);
    if (relations.length >= DB_LIMITS.maxRelations) {
      truncated = true;
      return;
    }
    relations.push({ from, to, via });
  };
  for (const t of tables) {
    for (const fk of t.foreignKeys) addRel({ from: t.name, to: fk.refTable, via: fk.columns.length > 0 ? fk.columns.join(', ') : null });
  }
  for (const r of results) for (const rel of r.extraRelations) addRel(rel);

  const { findings, truncated: findingsTruncated } = deriveFindings(tables, scannerVersion);
  const sources = [...new Set(entities.map((e) => e.source))].sort();
  return { entities, relations, sources, truncated, findings, findingsTruncated, notParsed };
}
