// Static DB schema contract (Phase 2, workstream C; module 04 "Database static analysis").
// Schema files are read as DATA only (never executed). Table, column and type names come from an untrusted
// repository: length-capped, control characters rejected, never echoed in errors, rendered as text, and every
// Mermaid label goes through sanitizeErLabel. Column DEFAULT values are NOT part of the contract (a default could
// embed a secret literal), and the strict schemas below reject any extra key.

import { z } from 'zod';
import type { SecurityModuleProjectDto } from './security-modules-api.js';

export const DB_STATIC_MODULE_ID = '04';
export const DB_SCHEMA_CHECK_ID = 'db_schema_extract';
export const MAX_DB_ENTITIES = 2000;
export const MAX_DB_RELATIONS = 10000;
export const MAX_DB_COLUMNS_PER_ENTITY = 500;
/** Bound on JSON.stringify(columns). Lower than the 256 KiB SQL CHECK because jsonb::text adds spaces. */
export const MAX_COLUMNS_JSON_BYTES = 200_000;

export type DbEntityKind = 'table' | 'model';
export type DbEntitySource = 'prisma' | 'sql_migration' | 'django' | 'alembic' | 'sqlalchemy' | 'typeorm';
export const DB_ENTITY_SOURCES = ['prisma', 'sql_migration', 'django', 'alembic', 'sqlalchemy', 'typeorm'] as const;

export interface DbColumnDto {
  name: string;
  type: string;
  /** null = the parser could not tell. */
  nullable: boolean | null;
  primaryKey: boolean;
}

export interface DbEntityDto {
  name: string;
  kind: DbEntityKind;
  source: DbEntitySource;
  columns: DbColumnDto[];
  file: string;
}

export interface DbRelationDto {
  from: string;
  to: string;
  via: string | null;
}

export interface DbSchemaResponse {
  auditId: string | null;
  entities: DbEntityDto[];
  relations: DbRelationDto[];
  sources: string[];
  /** True when the list is cut (listing cap) or the audit reached the ingest cap, so it may be incomplete. */
  truncated: boolean;
}

export interface DbSchemaProjectDto extends SecurityModuleProjectDto {
  schema: DbSchemaResponse;
}

export interface DbSchemaModuleResponse {
  moduleId: '04';
  projects: DbSchemaProjectDto[];
}

// ---- Worker ingest (POST /v1/internal/audits/:id/db-schema, token scope 'audit') ----

const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;
const Name = (max: number) => z.string().min(1).max(max).regex(NO_CONTROL);

export const DbColumnIngestSchema = z
  .object({
    name: Name(300),
    // May be empty when a parser finds no type (e.g. a Django field class it does not know).
    type: z.string().max(200).regex(NO_CONTROL),
    nullable: z.boolean().nullable(),
    primaryKey: z.boolean(),
  })
  .strict();

export const DbEntityIngestSchema = z
  .object({
    name: Name(300),
    kind: z.enum(['table', 'model']),
    source: z.enum(DB_ENTITY_SOURCES),
    columns: z.array(DbColumnIngestSchema).max(MAX_DB_COLUMNS_PER_ENTITY),
    file: z
      .string()
      .min(1)
      .max(1000)
      .regex(NO_CONTROL)
      .refine((p) => !p.startsWith('/') && !p.includes('\\') && !/^[A-Za-z]:/.test(p), { message: 'path must be relative' })
      .refine((p) => !p.split('/').includes('..'), { message: 'path must not contain ..' }),
  })
  .strict()
  .refine((e) => JSON.stringify(e.columns).length <= MAX_COLUMNS_JSON_BYTES, { message: 'columns too large' });

export const DbRelationIngestSchema = z.object({ from: Name(300), to: Name(300), via: Name(300).nullable() }).strict();

export const DbSchemaIngestRequestSchema = z
  .object({
    moduleId: z.literal('04'),
    scanner: z.string().min(1).max(100),
    scannerVersion: z.string().min(1).max(100),
    entities: z.array(DbEntityIngestSchema).max(MAX_DB_ENTITIES),
    relations: z.array(DbRelationIngestSchema).max(MAX_DB_RELATIONS),
    // Not persisted (no column in migration 0018); the public flag is derived from the stored counts instead.
    truncated: z.boolean().optional(),
  })
  .strict()
  // Whole-body bound so the request always fits the 20 MB parser limit documented on the internal controller.
  .refine((b) => JSON.stringify(b.entities).length <= 15_000_000, { message: 'entities too large' });
export type DbSchemaIngestRequest = z.infer<typeof DbSchemaIngestRequestSchema>;

// ---- Mermaid rendering (pure) ----

export const DEFAULT_ER_MAX_NODES = 200;
const MAX_ER_LABEL_CODEPOINTS = 60;

/**
 * Same allow-list approach as workstream B's sanitizeMermaidLabel (kept local so this file has no cross-dependency):
 * after NFKC (folds full-width quotes/brackets to ASCII so they are caught) only letters, digits, space and . _ / @ -
 * survive; runs of '-' collapse so a label can never contain an arrow. Result is always put inside double quotes.
 */
export function sanitizeErLabel(raw: string, maxCodePoints: number = MAX_ER_LABEL_CODEPOINTS): string {
  let s = String(raw).normalize('NFKC').replace(/[^\p{L}\p{N} ._/@-]/gu, ' ');
  s = s.replace(/-{2,}/g, '-').replace(/\s+/g, ' ').trim();
  const cps = Array.from(s);
  if (cps.length > maxCodePoints) s = cps.slice(0, maxCodePoints).join('').trimEnd() + '...';
  return s === '' ? 'unnamed' : s;
}

/**
 * Builds Mermaid text for the entity relations. Deliberately a flowchart (one box per table/model, one arrow per
 * relation) and not Mermaid's erDiagram: erDiagram puts entity names in syntax position, and it is not verified here
 * that a quoted alias is accepted by every Mermaid version in use, whereas the flowchart node ids below are
 * generated (e1, e2, ...) so no repo text ever appears outside a double-quoted, sanitised label.
 * Pure and deterministic (output does not depend on input order). Relation ends that match no captured entity are
 * drawn as dashed 'not captured' boxes, never silently dropped. Pastel fills only.
 */
export function buildErMermaid(schema: DbSchemaResponse, opts: { maxNodes?: number } = {}): string {
  const maxNodes = Math.max(1, Math.floor(opts.maxNodes ?? DEFAULT_ER_MAX_NODES));
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

  // One node per entity name (the same table can appear in several migration files): keep the widest definition.
  const byName = new Map<string, number>();
  for (const e of schema.entities) byName.set(e.name, Math.max(byName.get(e.name) ?? 0, e.columns.length));
  const kindOf = new Map<string, DbEntityKind>();
  for (const e of schema.entities) if (!kindOf.has(e.name)) kindOf.set(e.name, e.kind);

  const known = [...byName.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
  const keptKnown = known.slice(0, maxNodes).map(([n]) => n);
  const omitted = known.length - keptKnown.length;

  // Relation ends outside the captured entities become 'not captured' nodes (bounded by the remaining budget).
  const externalNames = new Set<string>();
  for (const r of schema.relations) {
    if (!byName.has(r.from)) externalNames.add(r.from);
    if (!byName.has(r.to)) externalNames.add(r.to);
  }
  const keptExternal = [...externalNames].sort(cmp).slice(0, Math.max(0, maxNodes - keptKnown.length));

  const ordered = [...keptKnown].sort(cmp);
  const idOf = new Map<string, string>();
  let i = 0;
  for (const n of ordered) idOf.set(n, `e${++i}`);
  for (const n of keptExternal) idOf.set(n, `e${++i}`);

  const lines: string[] = ['flowchart LR'];
  for (const n of ordered) {
    const cols = byName.get(n) ?? 0;
    lines.push(`  ${idOf.get(n)}["${sanitizeErLabel(n)} - ${cols} columns"]`);
    lines.push(`  class ${idOf.get(n)} ${kindOf.get(n) === 'model' ? 'kModel' : 'kTable'}`);
  }
  for (const n of keptExternal) {
    lines.push(`  ${idOf.get(n)}["${sanitizeErLabel(n)} - not captured"]`);
    lines.push(`  class ${idOf.get(n)} kUnknown`);
  }

  let dropped = 0;
  const seen = new Set<string>();
  const rels = schema.relations
    .map((r) => ({ r, a: idOf.get(r.from), b: idOf.get(r.to) }))
    .filter((x): x is { r: DbRelationDto; a: string; b: string } => {
      const ok = x.a !== undefined && x.b !== undefined;
      if (!ok) dropped++;
      return ok;
    })
    .sort((x, y) => cmp(x.r.from, y.r.from) || cmp(x.r.to, y.r.to) || cmp(x.r.via ?? '', y.r.via ?? ''));
  for (const { a, b } of rels) {
    const key = `${a}>${b}`; // one arrow per pair keeps large schemas readable; the table lists every column
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`  ${a} -->|references| ${b}`);
  }

  if (omitted > 0 || dropped > 0 || schema.truncated) {
    const note = omitted > 0 ? `${omitted} more entities not shown` : 'Diagram may be incomplete';
    lines.push(`  etrunc["${note}"]`);
    lines.push('  class etrunc kTruncated');
    lines.push(`  %% truncated: omittedEntities=${omitted} droppedRelations=${dropped} scanLimit=${schema.truncated}`);
  }
  lines.push('  classDef kTable fill:#e8f1fb,stroke:#7aa6d6,color:#1f2d3d');
  lines.push('  classDef kModel fill:#e9f6ec,stroke:#7bb88a,color:#1f2d3d');
  lines.push('  classDef kUnknown fill:#f1ecfa,stroke:#a18fd0,color:#1f2d3d,stroke-dasharray:4 3');
  lines.push('  classDef kTruncated fill:#fff7d6,stroke:#d4b84a,color:#1f2d3d,stroke-dasharray:4 3');
  return lines.join('\n');
}
