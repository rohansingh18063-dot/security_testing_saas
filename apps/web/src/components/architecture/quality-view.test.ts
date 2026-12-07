import { describe, expect, it } from "vitest";
import {
  describeCycle,
  listCountText,
  listState,
  sortComplexFunctions,
  sortCycles,
  sortLargeFiles,
} from "./quality-view";

describe("listState keeps the five states honest", () => {
  it("an empty list is 'none' only when the check passed", () => {
    expect(listState("passed", [])).toEqual({ kind: "none" });
  });
  it("an empty list of a check that did not pass is never 'none found'", () => {
    for (const o of ["not_assessed", "not_applicable", "error", "failed"] as const) {
      expect(listState(o, [])).toEqual({ kind: "not_assessed", outcome: o });
    }
  });
  it("items are shown only for a passed check", () => {
    expect(listState("passed", [1, 2])).toEqual({ kind: "items", items: [1, 2] });
    expect(listState("error", [1, 2]).kind).toBe("not_assessed");
  });
});

describe("sorting", () => {
  it("large files: most lines first, ties by path", () => {
    const r = sortLargeFiles([
      { file: "b.ts", lines: 10 },
      { file: "a.ts", lines: 10 },
      { file: "c.ts", lines: 99 },
    ]);
    expect(r.map((x) => x.file)).toEqual(["c.ts", "a.ts", "b.ts"]);
  });
  it("complex functions: highest first, ties by file then name, input untouched", () => {
    const input = [
      { file: "b.ts", name: "f", complexity: 5 },
      { file: "a.ts", name: "z", complexity: 5 },
      { file: "a.ts", name: "y", complexity: 5 },
      { file: "c.ts", name: "g", complexity: 40 },
    ];
    const r = sortComplexFunctions(input);
    expect(r.map((x) => `${x.file}:${x.name}`)).toEqual(["c.ts:g", "a.ts:y", "a.ts:z", "b.ts:f"]);
    expect(input[0]?.file).toBe("b.ts");
  });
  it("cycles: shortest first", () => {
    const r = sortCycles([["a", "b", "c"], ["x", "y"]]);
    expect(r[0]).toEqual(["x", "y"]);
  });
});

describe("describeCycle", () => {
  it("closes the chain back to its start", () => {
    expect(describeCycle(["a.ts", "b.ts"])).toBe("a.ts → b.ts → a.ts");
  });
  it("does not duplicate an already closed chain", () => {
    expect(describeCycle(["a.ts", "b.ts", "a.ts"])).toBe("a.ts → b.ts → a.ts");
  });
  it("returns plain text and leaves hostile names untouched (React escapes them)", () => {
    expect(describeCycle(["<img src=x onerror=1>.ts", "b.ts"])).toContain("<img src=x onerror=1>.ts");
  });
  it("handles an empty cycle", () => {
    expect(describeCycle([])).toBe("");
  });
});

describe("listCountText", () => {
  it("says when the list is cut", () => {
    expect(listCountText(25, 80)).toBe("first 25 of 80");
    expect(listCountText(80, 80)).toBe("80");
  });
});
