// Pure helpers for the API inventory and Database pages (no React; unit-tested).
// Everything here handles repo-derived text, which is hostile: helpers only shape and
// bound it, rendering as plain text is the components' job.
// Rule everywhere: unknown or missing data is shown as unknown, never as fine.

import type { ApiEndpointDto, DbEntityDto, DbRelationDto, DbSchemaResponse } from "@audit/shared";

export { toOutcome } from "../deps/format";

/** Heuristic wording required by the product for endpoints without detected auth. */
export const AUTH_NONE_TEXT = "No authentication middleware detected (heuristic - verify manually)";
export const AUTH_MIDDLEWARE_TEXT = "Authentication middleware detected (heuristic - verify manually)";
export const AUTH_UNKNOWN_TEXT = "Could not tell (heuristic - verify manually)";

export function authText(auth: string): string {
  if (auth === "none_detected") return AUTH_NONE_TEXT;
  if (auth === "middleware_detected") return AUTH_MIDDLEWARE_TEXT;
  return AUTH_UNKNOWN_TEXT; // unknown values are never read as "protected"
}

/** Short chip label; the long heuristic wording stays in the tooltip and the detail text. */
export function authShortLabel(auth: string): string {
  if (auth === "none_detected") return "No auth detected";
  if (auth === "middleware_detected") return "Auth detected";
  return "Auth unknown";
}

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isStateChanging(method: string): boolean {
  return STATE_CHANGING.has(normaliseMethod(method));
}

/** Upper-case HTTP verb; anything that is not 1-10 letters becomes "UNKNOWN" (it is shown as text only). */
export function normaliseMethod(method: unknown): string {
  if (typeof method !== "string") return "UNKNOWN";
  const m = method.trim().toUpperCase();
  return /^[A-Z]{1,10}$/.test(m) ? m : "UNKNOWN";
}

const METHOD_RANK: Record<string, number> = { GET: 0, POST: 1, PUT: 2, PATCH: 3, DELETE: 4 };

export function methodRank(method: string): number {
  return METHOD_RANK[normaliseMethod(method)] ?? 9;
}

/** Stable order: file, then line, then method, then path. Does not mutate the input. */
export function sortEndpoints(list: readonly ApiEndpointDto[]): ApiEndpointDto[] {
  return [...list].sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      methodRank(a.method) - methodRank(b.method) ||
      a.path.localeCompare(b.path),
  );
}

export interface EndpointFilter {
  q: string;
  /** null = all methods */
  method: string | null;
  /** true = only state-changing endpoints with no auth detected (the heuristic review list) */
  needsReviewOnly: boolean;
}

/** True when the heuristic flags the endpoint for a manual look. */
export function needsAuthReview(e: Pick<ApiEndpointDto, "method" | "auth">): boolean {
  return isStateChanging(e.method) && e.auth === "none_detected";
}

/** Case-insensitive substring search over method, path, file and framework. Never a regex. */
export function filterEndpoints(list: readonly ApiEndpointDto[], f: EndpointFilter): ApiEndpointDto[] {
  const q = f.q.trim().toLowerCase();
  return list.filter((e) => {
    if (f.method !== null && normaliseMethod(e.method) !== f.method) return false;
    if (f.needsReviewOnly && !needsAuthReview(e)) return false;
    if (q === "") return true;
    return (
      e.path.toLowerCase().includes(q) ||
      e.file.toLowerCase().includes(q) ||
      e.framework.toLowerCase().includes(q) ||
      normaliseMethod(e.method).toLowerCase().includes(q)
    );
  });
}

export interface Page<T> {
  items: T[];
  /** zero-based, clamped into range */
  page: number;
  pages: number;
  total: number;
}

export function paginate<T>(list: readonly T[], page: number, size: number): Page<T> {
  const s = Math.max(1, Math.floor(size));
  const pages = Math.max(1, Math.ceil(list.length / s));
  const p = Math.min(Math.max(0, Number.isFinite(page) ? Math.floor(page) : 0), pages - 1);
  return { items: list.slice(p * s, p * s + s), page: p, pages, total: list.length };
}

export interface FileGroup {
  file: string;
  endpoints: ApiEndpointDto[];
}

/** Groups an already sorted list by file, keeping first-seen file order. */
export function groupByFile(list: readonly ApiEndpointDto[]): FileGroup[] {
  const groups: FileGroup[] = [];
  const index = new Map<string, FileGroup>();
  for (const e of list) {
    let g = index.get(e.file);
    if (!g) {
      g = { file: e.file, endpoints: [] };
      index.set(e.file, g);
      groups.push(g);
    }
    g.endpoints.push(e);
  }
  return groups;
}

export interface InventorySummary {
  total: number;
  byMethod: { method: string; count: number }[];
  noAuthDetected: number;
  middlewareDetected: number;
  authUnknown: number;
  /** State-changing endpoints with no auth detected (the heuristic review list). */
  needsReview: number;
}

export function summariseInventory(list: readonly ApiEndpointDto[]): InventorySummary {
  const counts = new Map<string, number>();
  let none = 0;
  let mw = 0;
  let unk = 0;
  let review = 0;
  for (const e of list) {
    const m = normaliseMethod(e.method);
    counts.set(m, (counts.get(m) ?? 0) + 1);
    if (e.auth === "none_detected") none += 1;
    else if (e.auth === "middleware_detected") mw += 1;
    else unk += 1;
    if (needsAuthReview(e)) review += 1;
  }
  const byMethod = [...counts.entries()]
    .map(([method, count]) => ({ method, count }))
    .sort((a, b) => methodRank(a.method) - methodRank(b.method) || a.method.localeCompare(b.method));
  return { total: list.length, byMethod, noAuthDetected: none, middlewareDetected: mw, authUnknown: unk, needsReview: review };
}

export type InventoryView =
  | { kind: "no_audit" }
  | { kind: "not_checked"; outcome: string }
  | { kind: "empty" } // assessed, but no routes found: say so, do not say "secure"
  | { kind: "ready" };

/**
 * Which body the API page shows. Honest states: no audit; module did not produce a
 * result (not assessed / not applicable / error); assessed with zero routes; ready.
 */
export function inventoryView(p: {
  auditId: string | null;
  checks: readonly { checkId: string; outcome: unknown }[];
  inventory: { total: number; endpoints: readonly unknown[] } | null;
}): InventoryView {
  if (p.auditId === null) return { kind: "no_audit" };
  const check = p.checks.find((c) => c.checkId === "api_inventory");
  const o = typeof check?.outcome === "string" ? check.outcome : "not_assessed";
  if (p.inventory === null) {
    return { kind: "not_checked", outcome: ["passed", "failed", "not_assessed", "not_applicable", "error"].includes(o) ? o : "not_assessed" };
  }
  if (p.inventory.total === 0 && p.inventory.endpoints.length === 0) return { kind: "empty" };
  return { kind: "ready" };
}

// ---------- Database ----------

const SOURCE_LABEL: Record<string, string> = {
  prisma: "Prisma schema",
  sql_migration: "SQL migration",
  django: "Django models",
  alembic: "Alembic migration",
  sqlalchemy: "SQLAlchemy models",
  typeorm: "TypeORM entities",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? "Unknown source";
}

export function kindLabel(kind: string): string {
  return kind === "table" ? "Table" : kind === "model" ? "Model" : "Unknown";
}

/** Column type text from a parser: bounded so a hostile value cannot blow up the layout. */
export function clampText(value: unknown, max = 80): string {
  const s = typeof value === "string" ? value : "";
  if (s === "") return "unknown";
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function nullableLabel(nullable: boolean | null): string {
  if (nullable === true) return "Yes";
  if (nullable === false) return "No";
  return "Unknown"; // the parser could not tell: never shown as "No"
}

export function primaryKeyColumns(e: Pick<DbEntityDto, "columns">): string[] {
  return e.columns.filter((c) => c.primaryKey).map((c) => c.name);
}

/** Tables with a column list but no primary key column (the structural check behind the finding). */
export function entitiesWithoutPrimaryKey(list: readonly DbEntityDto[]): DbEntityDto[] {
  return list.filter((e) => e.kind === "table" && e.columns.length > 0 && primaryKeyColumns(e).length === 0);
}

export interface EntityFilter {
  q: string;
  /** null = all sources */
  source: string | null;
}

/** Substring search over entity name, file and column names. Never a regex. */
export function filterEntities(list: readonly DbEntityDto[], f: EntityFilter): DbEntityDto[] {
  const q = f.q.trim().toLowerCase();
  return list
    .filter((e) => {
      if (f.source !== null && e.source !== f.source) return false;
      if (q === "") return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.file.toLowerCase().includes(q) ||
        e.columns.some((c) => c.name.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file));
}

export interface ResolvedRelation extends DbRelationDto {
  /** False when the end is not among the extracted entities (shown as "not in the parsed files"). */
  fromKnown: boolean;
  toKnown: boolean;
}

export function resolveRelations(schema: Pick<DbSchemaResponse, "entities" | "relations">): ResolvedRelation[] {
  const names = new Set(schema.entities.map((e) => e.name));
  return schema.relations
    .map((r) => ({ ...r, fromKnown: names.has(r.from), toKnown: names.has(r.to) }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || (a.via ?? "").localeCompare(b.via ?? ""));
}

/** Largest ER diagram drawn; bigger schemas are cut and the page says so. */
export const ER_MAX_ENTITIES = 60;

/**
 * Subset for drawing: the first `max` entities by name and only relations whose
 * both ends are in that subset. `trimmed` tells the page to show a notice.
 */
export function erSubset(schema: DbSchemaResponse, max = ER_MAX_ENTITIES): { schema: DbSchemaResponse; trimmed: boolean } {
  const sorted = [...schema.entities].sort((a, b) => a.name.localeCompare(b.name));
  const kept = sorted.slice(0, max);
  const names = new Set(kept.map((e) => e.name));
  const trimmed = sorted.length > max || schema.truncated;
  return {
    schema: {
      ...schema,
      entities: kept,
      relations: schema.relations.filter((r) => names.has(r.from) && names.has(r.to)),
    },
    trimmed,
  };
}

export type SchemaView =
  | { kind: "no_audit" }
  | { kind: "not_checked"; outcome: string }
  | { kind: "empty" }
  | { kind: "ready" };

/** Same honest states as inventoryView, for the Database page (check id db_schema_extract). */
export function schemaView(p: {
  auditId: string | null;
  checks: readonly { checkId: string; outcome: unknown }[];
  schema: { entities: readonly unknown[] } | null;
}): SchemaView {
  if (p.auditId === null) return { kind: "no_audit" };
  const check = p.checks.find((c) => c.checkId === "db_schema_extract");
  const o = typeof check?.outcome === "string" ? check.outcome : "not_assessed";
  if (p.schema === null) {
    return { kind: "not_checked", outcome: ["passed", "failed", "not_assessed", "not_applicable", "error"].includes(o) ? o : "not_assessed" };
  }
  if (p.schema.entities.length === 0) return { kind: "empty" };
  return { kind: "ready" };
}
