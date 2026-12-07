import type { DbEntityDto, DbRelationDto } from '@audit/shared';

/**
 * Internal shapes of the module 04 (static database schema) pipeline.
 * Parsers are pure functions: text in, ParsedTable[] out. Nothing here executes, imports or connects
 * to anything; every input is untrusted repository text.
 */

/** Caps. The ingest endpoint (c5) enforces 2000 entities; the others are this runner's own bounds. */
export const DB_LIMITS = {
  /** Largest single file that is read at all. Larger files are skipped and counted, never half-parsed. */
  maxFileBytes: 1024 * 1024,
  /** Total bytes read per audit. */
  maxTotalBytes: 16 * 1024 * 1024,
  maxFiles: 400,
  /** Directory walk bounds (same idea as the AppSec language scan). */
  maxWalkEntries: 50_000,
  maxWalkDepth: 12,
  maxEntities: 2000,
  /** Matches the 0018 migration comment: columns is a JSON array of at most 500 items. */
  maxColumnsPerEntity: 500,
  maxRelations: 5000,
  /** The ingest schema (shared db-schema-api.ts) rejects columns JSON over 200000 chars per entity and entities JSON over 15 MB; stay under both. */
  maxColumnsJsonBytes: 190_000,
  maxEntitiesJsonBytes: 14_000_000,
  /** Statements looked at per SQL input (a hostile file could hold millions of tiny statements). */
  maxSqlStatements: 50_000,
  maxFindings: 1000,
} as const;

export type DbSource = DbEntityDto['source'];

export interface ParsedColumn {
  name: string;
  /** Type text as written (cleaned, max 64 chars). Defaults are never captured (they could hold secret literals). */
  type: string;
  /** null = unknown. */
  nullable: boolean | null;
  primaryKey: boolean;
}

export interface ParsedForeignKey {
  columns: string[];
  /** Referenced table or model name as written (may be outside the parsed set). */
  refTable: string;
  line: number | null;
}

export interface ParsedIndex {
  columns: string[];
  unique: boolean;
}

export interface ParsedTable {
  name: string;
  kind: 'table' | 'model';
  source: DbSource;
  file: string;
  line: number;
  columns: ParsedColumn[];
  foreignKeys: ParsedForeignKey[];
  indexes: ParsedIndex[];
  /**
   * True when this parser fully understood how the table's keys are defined. A "no primary key" finding is only
   * allowed when this is true (an ALTER or index statement we could not read may have added one).
   */
  keysKnown: boolean;
  /** True when index information may be incomplete (unread statements, expression indexes). Blocks the FK-index finding. */
  indexesUncertain: boolean;
  /** MySQL/InnoDB creates an index on foreign key columns by itself, so the FK-index finding does not apply. */
  mysqlLike: boolean;
}

export interface ParseResult {
  tables: ParsedTable[];
  /** Schema-changing statements (create/alter/drop and their ORM equivalents) that were seen but not understood. */
  notParsed: number;
  /** Relations to emit in addition to those derived from foreignKeys (ORM relation fields). */
  extraRelations: DbRelationDto[];
  /** True when an input cap was hit; the result is then a partial view. */
  truncated: boolean;
}

export const emptyResult = (): ParseResult => ({ tables: [], notParsed: 0, extraRelations: [], truncated: false });

export interface SchemaFile {
  /** Path relative to the workspace root, forward slashes. */
  path: string;
  content: string;
}
