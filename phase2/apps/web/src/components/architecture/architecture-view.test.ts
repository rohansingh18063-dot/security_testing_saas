import { buildMermaid, type ArchitectureEdgeDto, type ArchitectureGraphDto, type CoverageResponse } from "@audit/shared";
import { describe, expect, it } from "vitest";
import {
  autoCollapseDepth,
  collapseGraph,
  describeEvidence,
  edgeLocation,
  edgeRows,
  exportFileName,
  findClickedEdge,
  graphStats,
  groupKey,
  isInferredEdge,
  mermaidPlan,
  moduleCheckState,
  nextZoom,
  normaliseOutcome,
  parseEdgeDomId,
  parseViewBox,
  pickLatestTerminalAudit,
  searchGraph,
  visibleEdges,
  zoomedSize,
} from "./architecture-view";

const edge = (p: Partial<ArchitectureEdgeDto> & Pick<ArchitectureEdgeDto, "from" | "to">): ArchitectureEdgeDto => ({
  kind: "import",
  evidence: "confirmed",
  file: "src/a.ts",
  line: 3,
  note: null,
  ...p,
});

const graph = (over: Partial<ArchitectureGraphDto> = {}): ArchitectureGraphDto => ({
  auditId: "11111111-2222-3333-4444-555555555555",
  diagram: "folders",
  nodes: [
    { id: "src/api", label: "api", kind: "folder", fileCount: 5 },
    { id: "src/api/v1", label: "v1", kind: "folder", fileCount: 3 },
    { id: "src/db", label: "db", kind: "folder", fileCount: 2 },
    { id: "lib", label: "lib", kind: "folder", fileCount: 9 },
  ],
  edges: [
    edge({ from: "src/api/v1", to: "src/db", file: "src/api/v1/x.ts", line: 4 }),
    edge({ from: "src/api", to: "src/db", file: "src/api/y.ts", line: 9 }),
    edge({ from: "src/api", to: "lib", evidence: "inferred", file: null, line: null, note: "folder name suggests a shared library" }),
    edge({ from: "src/api", to: "src/api/v1", file: "src/api/z.ts", line: 1 }),
  ],
  truncated: false,
  ...over,
});

describe("normaliseOutcome", () => {
  it("never turns an unknown value into passed", () => {
    expect(normaliseOutcome("passed")).toBe("passed");
    expect(normaliseOutcome("ok")).toBe("not_assessed");
    expect(normaliseOutcome(undefined)).toBe("not_assessed");
    expect(normaliseOutcome(1)).toBe("not_assessed");
  });
});

describe("pickLatestTerminalAudit", () => {
  const a = (status: string, createdAt: string) => ({ status, createdAt }) as never;
  it("ignores audits that are still running and picks the newest finished one", () => {
    const r = pickLatestTerminalAudit([
      a("running", "2026-03-01T00:00:00Z"),
      a("completed", "2026-01-01T00:00:00Z"),
      a("completed_partial", "2026-02-01T00:00:00Z"),
    ]);
    expect(r).toMatchObject({ createdAt: "2026-02-01T00:00:00Z" });
  });
  it("returns undefined when nothing has finished", () => {
    expect(pickLatestTerminalAudit([a("queued", "2026-01-01T00:00:00Z")])).toBeUndefined();
    expect(pickLatestTerminalAudit([])).toBeUndefined();
  });
});

describe("moduleCheckState", () => {
  const cov = (modules: CoverageResponse["modules"]): CoverageResponse => ({ auditId: "a", modules, overallCoverage: 0 }) as CoverageResponse;
  it("a module missing from the audit is 'not part of the audit', not passed", () => {
    expect(moduleCheckState(cov([]), "10", "arch_graph")).toEqual({ kind: "module_not_in_audit" });
  });
  it("a listed module without the check is not_assessed", () => {
    const r = moduleCheckState(cov([{ moduleId: "10", name: "Architecture", coverage: 0, checks: [] }]), "10", "arch_graph");
    expect(r).toMatchObject({ kind: "check", outcome: "not_assessed" });
  });
  it("passes the five states and reasons through; unknown outcome becomes not_assessed", () => {
    const mk = (outcome: string, reasonCode: string | null = null, reason: string | null = null) =>
      cov([{ moduleId: "10", name: "A", coverage: 0, checks: [{ checkId: "arch_graph", name: "Architecture graph", outcome, reasonCode, reason, mandatory: true }] }]);
    expect(moduleCheckState(mk("passed"), "10", "arch_graph")).toMatchObject({ outcome: "passed", name: "Architecture graph" });
    expect(moduleCheckState(mk("not_applicable", "stack_not_applicable"), "10", "arch_graph")).toMatchObject({
      outcome: "not_applicable",
      reason: "This check does not apply to the files in this project.",
    });
    expect(moduleCheckState(mk("error", null, "boom"), "10", "arch_graph")).toMatchObject({ outcome: "error", reason: "boom" });
    expect(moduleCheckState(mk("weird"), "10", "arch_graph")).toMatchObject({ outcome: "not_assessed" });
  });
});

describe("edge helpers", () => {
  it("confirmed import is solid; inferred evidence or kind is dashed (same rule as buildMermaid)", () => {
    expect(isInferredEdge(edge({ from: "a", to: "b" }))).toBe(false);
    expect(isInferredEdge(edge({ from: "a", to: "b", evidence: "inferred" }))).toBe(true);
    expect(isInferredEdge(edge({ from: "a", to: "b", kind: "inferred" }))).toBe(true);
  });
  it("evidence only filter drops every inferred edge", () => {
    expect(visibleEdges(graph(), true)).toHaveLength(3);
    expect(visibleEdges(graph(), false)).toHaveLength(4);
  });
  it("edgeLocation gives file:line, file alone, or null", () => {
    expect(edgeLocation({ file: "a.ts", line: 7 })).toBe("a.ts:7");
    expect(edgeLocation({ file: "a.ts", line: null })).toBe("a.ts");
    expect(edgeLocation({ file: null, line: null })).toBeNull();
  });
  it("describeEvidence shows file:line for confirmed and the note for inferred", () => {
    expect(describeEvidence(edge({ from: "a", to: "b" }))).toBe("Confirmed from code at src/a.ts:3.");
    expect(describeEvidence(edge({ from: "a", to: "b", evidence: "inferred", file: null, line: null, note: "why" }))).toBe(
      "Inferred, not proven by a code statement. why",
    );
    expect(describeEvidence(edge({ from: "a", to: "b", evidence: "inferred", file: null, line: null, note: null }))).toContain(
      "No explanation was stored",
    );
  });
  it("edgeRows resolves labels, wording and where, deterministically", () => {
    const rows = edgeRows(graph(), false);
    expect(rows).toHaveLength(4);
    const inferred = rows.find((r) => r.evidenceText === "Inferred");
    expect(inferred).toMatchObject({ toLabel: "lib", lineStyleText: "dashed line", where: "folder name suggests a shared library" });
    const confirmed = rows.find((r) => r.where === "src/api/y.ts:9");
    expect(confirmed).toMatchObject({ fromLabel: "api", toLabel: "db", lineStyleText: "solid line", evidenceText: "Confirmed from code" });
    expect(edgeRows(graph(), true)).toHaveLength(3);
  });
  it("hostile labels stay plain strings (rendering escapes them)", () => {
    const g = graph({ nodes: [{ id: "x", label: '<script>alert(1)</script>', kind: "folder", fileCount: 1 }, { id: "y", label: "y", kind: "folder", fileCount: 1 }], edges: [edge({ from: "x", to: "y" })] });
    expect(edgeRows(g, false)[0]?.fromLabel).toBe("<script>alert(1)</script>");
  });
  it("graphStats counts confirmed and inferred", () => {
    expect(graphStats(graph(), false)).toEqual({ nodes: 4, edges: 4, confirmed: 3, inferred: 1 });
    expect(graphStats(graph(), true)).toEqual({ nodes: 4, edges: 3, confirmed: 3, inferred: 0 });
  });
});

describe("collapse by folder", () => {
  it("groupKey cuts folder paths and leaves short or non-path ids alone", () => {
    expect(groupKey("src/api/v1/deep", 2)).toBe("src/api");
    expect(groupKey("src/api", 2)).toBe("src/api");
    expect(groupKey("express", 2)).toBe("express");
    expect(groupKey("a/b", 1)).toBe("a");
  });

  it("autoCollapseDepth is null for small graphs and picks the deepest fitting depth for big ones", () => {
    expect(autoCollapseDepth(graph(), 200)).toBeNull();
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `p${i % 3}/q${Math.floor(i / 10)}/f${i}`, label: `f${i}`, kind: "folder" as const, fileCount: 1 }));
    const g = graph({ nodes, edges: [] });
    expect(autoCollapseDepth(g, 5)).toBe(1); // 3 groups at depth 1; depth 2 has 9 (> 5)
    expect(autoCollapseDepth(g, 12)).toBe(2); // depth 2 fits (9); depth 3 has 30
    expect(autoCollapseDepth(g, 2)).toBe(1); // nothing fits: fall back to the coarsest depth
  });

  it("merges nodes (file counts add), drops self loops and keeps one real example with a merge note", () => {
    const c = collapseGraph(graph(), 2);
    expect(c.nodes.map((n) => n.id).sort()).toEqual(["lib", "src/api", "src/db"]);
    expect(c.nodes.find((n) => n.id === "src/api")).toMatchObject({ fileCount: 8, label: "api" });
    // src/api -> src/api/v1 became a self loop and disappears
    expect(c.edges.some((e) => e.from === e.to)).toBe(false);
    const toDb = c.edges.find((e) => e.to === "src/db");
    expect(toDb).toMatchObject({ evidence: "confirmed", file: "src/api/v1/x.ts", line: 4 });
    expect(toDb?.note).toBe("2 connections merged; the location shown is one example");
  });

  it("never upgrades inferred evidence to confirmed when merging", () => {
    const g = graph({
      nodes: [
        { id: "a/x", label: "x", kind: "folder", fileCount: 1 },
        { id: "a/y", label: "y", kind: "folder", fileCount: 1 },
        { id: "b/z", label: "z", kind: "folder", fileCount: 1 },
      ],
      edges: [
        edge({ from: "a/x", to: "b/z", evidence: "inferred", file: null, line: null, note: "n1" }),
        edge({ from: "a/y", to: "b/z", evidence: "inferred", file: null, line: null, note: "n2" }),
      ],
    });
    const c = collapseGraph(g, 1);
    expect(c.edges).toHaveLength(1);
    expect(c.edges[0]?.evidence).toBe("inferred");
    expect(isInferredEdge(c.edges[0] as ArchitectureEdgeDto)).toBe(true);
  });

  it("keeps confirmed and inferred links between the same groups as separate edges", () => {
    const g = graph({
      nodes: [
        { id: "a/x", label: "x", kind: "folder", fileCount: 1 },
        { id: "b/z", label: "z", kind: "folder", fileCount: 1 },
      ],
      edges: [edge({ from: "a/x", to: "b/z" }), edge({ from: "a/x", to: "b/z", evidence: "inferred", file: null, line: null, note: "g" })],
    });
    expect(collapseGraph(g, 1).edges).toHaveLength(2);
  });
});

describe("searchGraph", () => {
  it("empty query returns the graph unchanged", () => {
    const g = graph();
    expect(searchGraph(g, "  ").graph).toBe(g);
  });
  it("keeps matches, their neighbours and the edges touching a match", () => {
    const r = searchGraph(graph(), "LIB");
    expect(r.matches).toBe(1);
    expect(r.graph.nodes.map((n) => n.id).sort()).toEqual(["lib", "src/api"]);
    expect(r.graph.edges).toHaveLength(1);
  });
  it("no match gives an empty graph and zero matches", () => {
    const r = searchGraph(graph(), "zzz");
    expect(r.matches).toBe(0);
    expect(r.graph.nodes).toHaveLength(0);
  });
});

describe("mermaidPlan (click mapping)", () => {
  it("numbers nodes exactly like buildMermaid does", () => {
    const g = graph();
    const plan = mermaidPlan(g, { maxNodes: 300 });
    const text = buildMermaid(g, { maxNodes: 300 });
    for (const [id, n] of plan.idOf) {
      const label = g.nodes.find((x) => x.id === id)?.label as string;
      expect(text).toContain(`${n}["${label}"]`);
    }
  });

  it("matches buildMermaid's cap and edge order (kept nodes, evidence filter)", () => {
    const g = graph();
    const plan = mermaidPlan(g, { maxNodes: 2, evidenceOnly: true });
    // The two nodes with most files are lib (9) and src/api (5); the confirmed src/api -> lib edge does not exist.
    expect([...plan.idOf.keys()].sort()).toEqual(["lib", "src/api"]);
    expect(plan.omittedNodes).toBe(2);
    expect(plan.edges).toHaveLength(0);
    const text = buildMermaid(g, { maxNodes: 2, evidenceOnly: true });
    expect(text).not.toContain("-->");
    expect(text).not.toContain("-.->");
  });

  it("counts parallel edges between the same pair with an occurrence index", () => {
    const g = graph({
      nodes: [
        { id: "a", label: "a", kind: "folder", fileCount: 1 },
        { id: "b", label: "b", kind: "folder", fileCount: 1 },
      ],
      edges: [edge({ from: "a", to: "b", file: "z.ts", line: 1 }), edge({ from: "a", to: "b", file: "y.ts", line: 2 })],
    });
    const plan = mermaidPlan(g, { maxNodes: 10 });
    expect(plan.edges.map((e) => [e.a, e.b, e.index, e.edge.file])).toEqual([
      ["n1", "n2", 0, "y.ts"],
      ["n1", "n2", 1, "z.ts"],
    ]);
    expect(findClickedEdge(plan, { a: "n1", b: "n2", index: 1 })?.file).toBe("z.ts");
    expect(findClickedEdge(plan, { a: "n1", b: "n2", index: 5 })).toBeNull();
  });

  it("parseEdgeDomId reads the usual id shapes and rejects others", () => {
    expect(parseEdgeDomId("L_n1_n2_0")).toEqual({ a: "n1", b: "n2", index: 0 });
    expect(parseEdgeDomId("L-n10-n3-2")).toEqual({ a: "n10", b: "n3", index: 2 });
    expect(parseEdgeDomId("arch-diagram-1_L_n1_n2_1")).toEqual({ a: "n1", b: "n2", index: 1 });
    expect(parseEdgeDomId("flowchart-n1-0")).toBeNull();
    expect(parseEdgeDomId("XL_n1_n2_0")).toBeNull();
    expect(parseEdgeDomId("")).toBeNull();
  });
});

describe("zoom helpers", () => {
  it("steps in and out and stays within the ends", () => {
    expect(nextZoom(1, "in")).toBe(1.5);
    expect(nextZoom(1, "out")).toBe(0.75);
    expect(nextZoom(4, "in")).toBe(4);
    expect(nextZoom(0.25, "out")).toBe(0.25);
    expect(nextZoom(1.23, "in")).toBe(1);
  });
  it("parseViewBox and zoomedSize reject bad input", () => {
    expect(parseViewBox("0 0 200 100")).toEqual([0, 0, 200, 100]);
    expect(parseViewBox("0,0,200,100")).toEqual([0, 0, 200, 100]);
    expect(parseViewBox("0 0 0 100")).toBeNull();
    expect(parseViewBox("a b c d")).toBeNull();
    expect(parseViewBox(null)).toBeNull();
    expect(zoomedSize("0 0 200 100", 1.5)).toEqual({ width: 300, height: 150 });
    expect(zoomedSize(undefined, 1)).toBeNull();
    expect(zoomedSize("0 0 200 100", 0)).toBeNull();
  });
});

describe("exportFileName", () => {
  it("is safe and short whatever the inputs", () => {
    expect(exportFileName("mmd", "folders", "11111111-2222-3333-4444-555555555555")).toBe("architecture-folders-11111111.mmd");
    expect(exportFileName("svg", "../x", "../../etc")).toBe("architecture-x-etc.svg");
    expect(exportFileName("svg", "", "")).toBe("architecture-diagram-audit.svg");
  });
});
