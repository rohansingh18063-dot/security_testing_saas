import { AUDIT_MODULE_STATUSES } from "@audit/shared";
import { describe, expect, it } from "vitest";
import { groupModules } from "./group-modules";

// Written, not yet run.
describe("groupModules", () => {
  it("puts every module status in exactly one group", () => {
    const modules = AUDIT_MODULE_STATUSES.map((status) => ({ status }));
    const groups = groupModules(modules);
    const total = Object.values(groups).reduce((n, g) => n + g.length, 0);
    expect(total).toBe(AUDIT_MODULE_STATUSES.length);
    for (const status of AUDIT_MODULE_STATUSES) {
      const hits = Object.values(groups).filter((g) => g.some((m) => m.status === status));
      expect(hits).toHaveLength(1);
    }
  });

  it("never lists not_assessed under Done", () => {
    const groups = groupModules([{ status: "not_assessed" as const }]);
    expect(groups.done).toHaveLength(0);
    expect(groups.couldNotRun).toHaveLength(1);
  });

  it("keeps input order within a group", () => {
    const groups = groupModules([
      { status: "error" as const, id: 1 },
      { status: "cancelled" as const, id: 2 },
    ]);
    expect(groups.couldNotRun.map((m) => m.id)).toEqual([1, 2]);
  });
});
