// Written, not yet run.
import type { ApiEndpointDto, DbEntityDto, DbSchemaResponse } from "@audit/shared";
import { describe, expect, it } from "vitest";
import {
  authText,
  AUTH_NONE_TEXT,
  clampText,
  entitiesWithoutPrimaryKey,
  erSubset,
  filterEndpoints,
  filterEntities,
  groupByFile,
  inventoryView,
  isStateChanging,
  needsAuthReview,
  normaliseMethod,
  nullableLabel,
  paginate,
  resolveRelations,
  schemaView,
  sortEndpoints,
  summariseInventory,
} from "./format";

const ep = (o: Partial<ApiEndpointDto>): ApiEndpointDto => ({
  id: "x",
  method: "GET",
  path: "/a",
  framework: "express",
  file: "src/a.ts",
  line: 1,
  auth: "unknown",
  params: [],
  ...o,
});

const ent = (o: Partial<DbEntityDto>): DbEntityDto => ({
  name: "users",
  kind: "table",
  source: "sql_migration",
  columns: [{ name: "id", type: "uuid", nullable: false, primaryKey: true }],
  file: "db/0001.sql",
  ...o,
});

describe("method and auth wording", () => {
  it("normalises methods and rejects odd values", () => {
    expect(normaliseMethod(" post ")).toBe("POST");
    expect(normaliseMethod("<script>")).toBe("UNKNOWN");
    expect(normaliseMethod(undefined)).toBe("UNKNOWN");
    expect(isStateChanging("delete")).toBe(true);
    expect(isStateChanging("GET")).toBe(false);
  });
  it("uses the required heuristic sentence and never reads unknown as protected", () => {
    expect(authText("none_detected")).toBe(AUTH_NONE_TEXT);
    expect(AUTH_NONE_TEXT).toBe("No authentication middleware detected (heuristic - verify manually)");
    expect(authText("bogus")).toContain("heuristic");
    expect(authText("bogus")).not.toContain("detected (");
  });
  it("flags only state-changing endpoints with no auth detected", () => {
    expect(needsAuthReview({ method: "POST", auth: "none_detected" })).toBe(true);
    expect(needsAuthReview({ method: "GET", auth: "none_detected" })).toBe(false);
    expect(needsAuthReview({ method: "POST", auth: "unknown" })).toBe(false);
  });
});

describe("filter, sort, group, paginate", () => {
  const list = [
    ep({ id: "1", method: "POST", path: "/users", file: "b.ts", line: 9, auth: "none_detected" }),
    ep({ id: "2", method: "GET", path: "/users", file: "b.ts", line: 3 }),
    ep({ id: "3", method: "GET", path: "/health", file: "a.ts", line: 1, framework: "fastify" }),
  ];
  it("sorts by file then line", () => {
    expect(sortEndpoints(list).map((e) => e.id)).toEqual(["3", "2", "1"]);
    expect(list[0]!.id).toBe("1"); // input not mutated
  });
  it("searches as plain text (regex characters are literal)", () => {
    const f = { q: "", method: null, needsReviewOnly: false };
    expect(filterEndpoints(list, { ...f, q: "USERS" })).toHaveLength(2);
    expect(filterEndpoints(list, { ...f, q: "fastify" })).toHaveLength(1);
    expect(filterEndpoints(list, { ...f, q: ".*" })).toHaveLength(0);
    expect(filterEndpoints(list, { ...f, method: "POST" })).toHaveLength(1);
    expect(filterEndpoints(list, { ...f, needsReviewOnly: true }).map((e) => e.id)).toEqual(["1"]);
  });
  it("groups by file in first-seen order", () => {
    const g = groupByFile(sortEndpoints(list));
    expect(g.map((x) => x.file)).toEqual(["a.ts", "b.ts"]);
    expect(g[1]!.endpoints).toHaveLength(2);
  });
  it("paginates and clamps the page", () => {
    const p = paginate([1, 2, 3, 4, 5], 9, 2);
    expect(p).toEqual({ items: [5], page: 2, pages: 3, total: 5 });
    expect(paginate([], -3, 10)).toEqual({ items: [], page: 0, pages: 1, total: 0 });
    expect(paginate([1, 2], Number.NaN, 10).page).toBe(0);
  });
  it("summarises counts", () => {
    const s = summariseInventory(list);
    expect(s.total).toBe(3);
    expect(s.byMethod).toEqual([{ method: "GET", count: 2 }, { method: "POST", count: 1 }]);
    expect(s.noAuthDetected).toBe(1);
    expect(s.authUnknown).toBe(2);
    expect(s.needsReview).toBe(1);
  });
});

describe("inventoryView and schemaView keep states honest", () => {
  const check = (id: string, outcome: string) => [{ checkId: id, outcome }];
  it("no audit", () => {
    expect(inventoryView({ auditId: null, checks: [], inventory: null })).toEqual({ kind: "no_audit" });
    expect(schemaView({ auditId: null, checks: [], schema: null })).toEqual({ kind: "no_audit" });
  });
  it("missing result is not assessed, never passed", () => {
    expect(inventoryView({ auditId: "a", checks: [], inventory: null })).toEqual({ kind: "not_checked", outcome: "not_assessed" });
    expect(inventoryView({ auditId: "a", checks: check("api_inventory", "weird"), inventory: null })).toEqual({
      kind: "not_checked",
      outcome: "not_assessed",
    });
    expect(schemaView({ auditId: "a", checks: check("db_schema_extract", "error"), schema: null })).toEqual({
      kind: "not_checked",
      outcome: "error",
    });
  });
  it("zero routes is its own state", () => {
    expect(inventoryView({ auditId: "a", checks: [], inventory: { total: 0, endpoints: [] } })).toEqual({ kind: "empty" });
    expect(inventoryView({ auditId: "a", checks: [], inventory: { total: 1, endpoints: [{}] } })).toEqual({ kind: "ready" });
    expect(schemaView({ auditId: "a", checks: [], schema: { entities: [] } })).toEqual({ kind: "empty" });
  });
});

describe("database helpers", () => {
  it("labels unknown nullability as Unknown", () => {
    expect(nullableLabel(null)).toBe("Unknown");
    expect(nullableLabel(false)).toBe("No");
  });
  it("clamps long text", () => {
    expect(clampText("x".repeat(200), 10)).toHaveLength(10);
    expect(clampText("", 10)).toBe("unknown");
    expect(clampText(42, 10)).toBe("unknown");
  });
  it("finds tables without a primary key only when columns are known", () => {
    const list = [
      ent({ name: "a", columns: [{ name: "x", type: "int", nullable: null, primaryKey: false }] }),
      ent({ name: "b" }),
      ent({ name: "c", columns: [] }),
      ent({ name: "d", kind: "model", columns: [{ name: "x", type: "int", nullable: null, primaryKey: false }] }),
    ];
    expect(entitiesWithoutPrimaryKey(list).map((e) => e.name)).toEqual(["a"]);
  });
  it("filters entities by name, column and source", () => {
    const list = [ent({ name: "users" }), ent({ name: "orders", source: "prisma", columns: [{ name: "total", type: "int", nullable: false, primaryKey: false }] })];
    expect(filterEntities(list, { q: "total", source: null }).map((e) => e.name)).toEqual(["orders"]);
    expect(filterEntities(list, { q: "", source: "prisma" }).map((e) => e.name)).toEqual(["orders"]);
    expect(filterEntities(list, { q: "", source: null }).map((e) => e.name)).toEqual(["orders", "users"]);
  });
  it("marks relation ends missing from the parsed files", () => {
    const r = resolveRelations({ entities: [ent({ name: "orders" })], relations: [{ from: "orders", to: "users", via: "user_id" }] });
    expect(r[0]).toMatchObject({ fromKnown: true, toKnown: false });
  });
  it("cuts big diagrams and drops dangling relations", () => {
    const entities = ["a", "b", "c"].map((name) => ent({ name }));
    const schema: DbSchemaResponse = {
      auditId: "x",
      entities,
      relations: [{ from: "a", to: "b", via: null }, { from: "a", to: "c", via: null }],
      sources: ["sql_migration"],
      truncated: false,
    };
    const r = erSubset(schema, 2);
    expect(r.trimmed).toBe(true);
    expect(r.schema.entities.map((e) => e.name)).toEqual(["a", "b"]);
    expect(r.schema.relations).toEqual([{ from: "a", to: "b", via: null }]);
    expect(erSubset(schema, 10).trimmed).toBe(false);
    expect(erSubset({ ...schema, truncated: true }, 10).trimmed).toBe(true);
  });
});
