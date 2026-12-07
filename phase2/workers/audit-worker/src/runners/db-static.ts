import type { FindingsIngestRequest } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import type { Phase2CApiMethods } from '../api-client.phase2-c.js';
import { log } from '../log.js';
import { ModuleError, type ModuleRunContext, type ModuleRunResult, type ModuleRunner } from '../runner.js';
import { collectSchemaFiles, looksLikeSqlAlchemyModels, type CollectResult } from './db/collect.js';
import { parseAlembicFiles } from './db/parsers/alembic.js';
import { parseDjangoModels } from './db/parsers/django.js';
import { parsePrisma } from './db/parsers/prisma.js';
import { parseSqlFiles } from './db/parsers/sql.js';
import { assembleSchema, DB_SCANNER } from './db/schema.js';
import type { ParseResult } from './db/types.js';

/**
 * Database static module (04): schema extraction from files in the repository.
 *
 * No container: the parsers are pure TypeScript that read file contents as TEXT. Nothing from the repository is
 * executed, imported or sent to a database, and no database is ever contacted (runtime database checks are a
 * different, later module and need explicit authorisation).
 *
 * Honest scope: this is "what the schema files say", not "what the database looks like". Findings are limited to
 * two clear structural risks and are labelled static. Unsupported ORMs (TypeORM, SQLAlchemy models) are reported
 * as not assessed, never as "no tables". Column DEFAULT values are never read or posted (they can hold secrets).
 *
 * Privacy: nothing parsed from the repository is logged (counts and ids only).
 */

/** Version of the parsers, recorded with the findings. Bump it when parser behaviour changes. */
export const DB_STATIC_PARSER_VERSION = '1.0.0';

export interface DbStaticRunnerDeps {
  collect: (root: string, signal: AbortSignal) => Promise<CollectResult>;
}

const defaultDeps: DbStaticRunnerDeps = { collect: collectSchemaFiles };

export function createDbStaticRunner(overrides: Partial<DbStaticRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return { moduleId: '04', run: (ctx) => runDbStatic(ctx, deps) };
}

/** The runner the registry uses. */
export const dbStaticRunner: ModuleRunner = createDbStaticRunner();

async function runDbStatic(ctx: ModuleRunContext, deps: DbStaticRunnerDeps): Promise<ModuleRunResult> {
  const root = await ctx.workspaceDir();
  const started = Date.now();

  // 1. Find and read the schema files (bounded, regular files only).
  const col = await deps.collect(root, ctx.signal);
  if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

  const unsupported = new Set(col.unsupported);

  if (col.files.length === 0) {
    // A cut-off or skipped file means "found nothing" is not proof of absence: never not_applicable then.
    if (col.truncated) {
      return {
        outcome: 'not_assessed',
        reasonCode: 'workspace_too_large_to_scan',
        reason: 'The repository is larger than this check searches, so schema files may exist that were not looked at.',
        summary: { parser: DB_SCANNER, filesRead: 0, truncated: true },
      };
    }
    if (col.skippedLarge > 0) {
      return {
        outcome: 'not_assessed',
        reasonCode: 'schema_files_too_large',
        reason: 'Schema files were found but they are larger than the size limit this check reads.',
        summary: { parser: DB_SCANNER, filesRead: 0, skippedLarge: col.skippedLarge },
      };
    }
    if (unsupported.size > 0) return unsupportedResult([...unsupported]);
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_supported_schema_files',
      reason: 'No Prisma, SQL migration, Django model or Alembic migration files were found, so there is no schema to extract.',
      summary: { parser: DB_SCANNER, filesRead: 0 },
    };
  }

  // 2. Parse. SQL files and Alembic files are applied together in order (later statements change earlier tables).
  const results: ParseResult[] = [];
  let parseErrors = 0;
  let units = 0;
  const run = (fn: () => ParseResult): void => {
    units++;
    if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');
    try {
      results.push(fn());
    } catch {
      // A parser bug or hostile input must not take the module down, but it must not look like "no tables" either:
      // it is counted and surfaced in the summary. The error text is not forwarded (it could quote file content).
      parseErrors++;
    }
  };

  const sqlFiles = col.files.filter((f) => f.kind === 'sql').map((f) => ({ path: f.path, content: f.content }));
  const alembicFiles = col.files.filter((f) => f.kind === 'alembic').map((f) => ({ path: f.path, content: f.content }));
  if (sqlFiles.length > 0) run(() => parseSqlFiles(sqlFiles));
  if (alembicFiles.length > 0) run(() => parseAlembicFiles(alembicFiles));
  for (const f of col.files) {
    if (f.kind === 'prisma') run(() => parsePrisma(f.content, f.path));
    else if (f.kind === 'django') {
      run(() => {
        const r = parseDjangoModels(f.content, f.path);
        // A models.py written for SQLAlchemy is not Django: record it as an unsupported ORM instead of "no models".
        if (r.tables.length === 0 && looksLikeSqlAlchemyModels(f.content)) unsupported.add('sqlalchemy');
        return r;
      });
    }
  }
  if (units > 0 && parseErrors === units) throw new ModuleError('tool', 'Schema parsers failed on every input');

  // 3. Merge and derive findings.
  const schema = assembleSchema(results, DB_STATIC_PARSER_VERSION);

  if (schema.entities.length === 0 && unsupported.size > 0) return unsupportedResult([...unsupported]);
  if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

  // 4. Post BEFORE returning completed. The schema first (a rejected schema means no findings are sent), then the
  //    findings. Both endpoints are idempotent. Column defaults are not part of the DTOs at all.
  // The cast lets this file compile before the two small api-client.ts edits are merged (harmless afterwards).
  const api = ctx.api as ApiClient & Phase2CApiMethods;
  try {
    await api.postDbSchema(ctx.auditId, {
      moduleId: '04',
      scanner: DB_SCANNER,
      scannerVersion: DB_STATIC_PARSER_VERSION,
      entities: schema.entities,
      relations: schema.relations,
      truncated: schema.truncated || col.truncated,
    });
    if (schema.findings.length > 0) {
      const body: FindingsIngestRequest = {
        moduleId: '04',
        scanner: DB_SCANNER,
        scannerVersion: DB_STATIC_PARSER_VERSION,
        findings: schema.findings,
      };
      await api.postFindings(ctx.auditId, body);
    }
  } catch (e) {
    if (e instanceof ApiError) {
      // 400 (a bound or format the API rejects), 403, 409 (module not running): retrying cannot help.
      throw new ModuleError('tool', `Schema was rejected by the API (status ${e.status})`);
    }
    throw new ModuleError('infra', 'Could not deliver the schema to the API');
  }

  const durationMs = Date.now() - started;
  log('db static scan finished', {
    auditId: ctx.auditId,
    entityCount: schema.entities.length,
    relationCount: schema.relations.length,
    findingsCount: schema.findings.length,
    durationMs,
  });

  return {
    outcome: 'completed',
    summary: {
      parser: DB_SCANNER,
      parserVersion: DB_STATIC_PARSER_VERSION,
      entityCount: schema.entities.length,
      relationCount: schema.relations.length,
      sources: schema.sources,
      filesRead: col.files.length,
      skippedLarge: col.skippedLarge,
      skippedBinary: col.skippedBinary,
      skippedUnsafeName: col.skippedUnsafeName,
      // "Not parsed" statements are surfaced, never hidden: the schema may be incomplete by this many statements.
      notParsedStatements: schema.notParsed,
      parseErrors,
      unsupportedOrms: [...unsupported].sort(),
      findingsCount: schema.findings.length,
      findingsTruncated: schema.findingsTruncated,
      truncated: schema.truncated || col.truncated,
      durationMs,
    },
  };
}

function unsupportedResult(orms: string[]): ModuleRunResult {
  const list = orms.sort().join(', ');
  return {
    outcome: 'not_assessed',
    reasonCode: 'schema_framework_not_supported',
    reason: `Database definitions were found (${list}) but this check cannot read that kind yet, so the schema was not assessed.`,
    summary: { parser: DB_SCANNER, unsupportedOrms: orms },
  };
}
