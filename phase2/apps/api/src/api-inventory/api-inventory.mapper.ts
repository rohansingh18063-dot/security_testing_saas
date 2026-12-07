import {
  API_INVENTORY_CHECK_ID,
  DB_SCHEMA_CHECK_ID,
  MAX_DB_COLUMNS_PER_ENTITY,
  scrubText,
  type ApiAuthHeuristic,
  type ApiEndpointDto,
  type DbColumnDto,
  type DbEntityDto,
  type DbEntitySource,
  type DbRelationDto,
  type ModuleCheckDto,
} from '@audit/shared';
import {
  deriveModuleCheck,
  type ModuleSpec,
  type ModuleStateRow,
} from '../security-modules/security-modules.mapper';

// Specs reuse the live ModuleSpec shape of /v1/security/appsec so findings, counts and summaries come from the same
// code. Neither module groups its findings (the web groups the inventory by file itself), hence the empty group().
export const API_DISCOVERY_SPEC: ModuleSpec = {
  moduleId: '03',
  checkId: API_INVENTORY_CHECK_ID,
  checkName: 'API endpoint inventory',
  incompleteReason: 'The API discovery check did not complete for this audit',
  group: () => [],
};

export const DB_STATIC_SPEC: ModuleSpec = {
  moduleId: '04',
  checkId: DB_SCHEMA_CHECK_ID,
  checkName: 'Database schema extraction',
  incompleteReason: 'The database schema check did not complete for this audit',
  group: () => [],
};

export const UNSUPPORTED_CODE = 'unsupported_framework';
export const NO_ROUTES_REASON =
  'No API routes were found. Either the project has none, or it uses a framework this check does not cover ' +
  '(covered: Express, Fastify, NestJS, Next.js app router, Flask, FastAPI). This is not a statement that the project has no API.';
export const NO_SCHEMA_REASON =
  'No database schema files were found that this check can read (Prisma, SQL migrations, Django, Alembic). ' +
  'This is not a statement that the project has no database.';

/**
 * Outcome of the module's check. Same rules as the Overview derivation (completed with findings => failed, completed
 * without => passed), with one honesty addition: a COMPLETED run that found nothing to inventory is not_assessed,
 * never passed, because we cannot tell "no routes/schema" from "framework not supported".
 */
export function deriveInventoryCheck(
  spec: Pick<ModuleSpec, 'checkId' | 'checkName' | 'incompleteReason'>,
  mod: ModuleStateRow,
  findingCount: number,
  itemCount: number,
  emptyReason: string,
): ModuleCheckDto {
  if (mod.module_status === 'completed' && itemCount === 0) {
    return {
      checkId: spec.checkId,
      name: spec.checkName,
      outcome: 'not_assessed',
      reasonCode: UNSUPPORTED_CODE,
      reason: emptyReason,
    };
  }
  return deriveModuleCheck(spec, mod, findingCount);
}

// ------------------------------------------------------------------ row mapping

export interface EndpointRow {
  id: string;
  audit_id: string;
  method: string;
  path: string;
  framework: string;
  file_path: string;
  line: number;
  auth: string;
  params: string[] | null;
}

export interface FrameworkCountRow {
  audit_id: string;
  framework: string;
  n: number | string;
}

export interface EntityRow {
  audit_id: string;
  name: string;
  kind: string;
  source: string;
  columns: unknown;
  file_path: string;
}

export interface RelationRow {
  audit_id: string;
  from_name: string;
  to_name: string;
  via: string | null;
}

export interface SourceCountRow {
  audit_id: string;
  source: string;
  n: number | string;
}

const AUTH_VALUES: readonly ApiAuthHeuristic[] = ['none_detected', 'middleware_detected', 'unknown'];
const ENTITY_SOURCES: readonly string[] = ['prisma', 'sql_migration', 'django', 'alembic', 'sqlalchemy', 'typeorm'];

/** Counter of values the generic scrubber changed (reported as a number only, never the values). */
export interface ScrubStats {
  scrubbed: number;
}

function clean(s: string, stats: ScrubStats): string {
  const out = scrubText(s);
  if (out !== s) stats.scrubbed++;
  return out;
}

export function toEndpointDto(r: EndpointRow, stats: ScrubStats): ApiEndpointDto {
  return {
    id: r.id,
    method: r.method,
    path: clean(r.path, stats),
    framework: r.framework,
    file: r.file_path,
    line: r.line,
    // A value outside the allowed set (impossible through the CHECK) degrades to 'unknown', never to a claim.
    auth: (AUTH_VALUES as readonly string[]).includes(r.auth) ? (r.auth as ApiAuthHeuristic) : 'unknown',
    params: (r.params ?? []).map((p) => clean(p, stats)),
  };
}

/** The columns jsonb was validated on ingest, but it is re-checked here: a malformed element is dropped, not trusted. */
export function toColumnDtos(raw: unknown, stats: ScrubStats): DbColumnDto[] {
  if (!Array.isArray(raw)) return [];
  const out: DbColumnDto[] = [];
  for (const c of raw.slice(0, MAX_DB_COLUMNS_PER_ENTITY)) {
    if (typeof c !== 'object' || c === null) continue;
    const o = c as Record<string, unknown>;
    if (typeof o.name !== 'string' || typeof o.type !== 'string') continue;
    out.push({
      name: clean(o.name, stats),
      type: clean(o.type, stats),
      nullable: typeof o.nullable === 'boolean' ? o.nullable : null,
      primaryKey: o.primaryKey === true,
    });
  }
  return out;
}

export function toEntityDto(r: EntityRow, stats: ScrubStats): DbEntityDto {
  return {
    name: clean(r.name, stats),
    kind: r.kind === 'model' ? 'model' : 'table',
    source: (ENTITY_SOURCES.includes(r.source) ? r.source : 'sql_migration') as DbEntitySource,
    columns: toColumnDtos(r.columns, stats),
    file: r.file_path,
  };
}

export function toRelationDto(r: RelationRow, stats: ScrubStats): DbRelationDto {
  return { from: clean(r.from_name, stats), to: clean(r.to_name, stats), via: r.via === null ? null : clean(r.via, stats) };
}

/** pg returns bigint counts as strings. */
export const num = (v: number | string): number => (typeof v === 'number' ? v : Number(v));
