import type { DetectionResult } from "@audit/shared";
import { describe, expect, it } from "vitest";
import { buildNotDetected, buildTechRows } from "./tech-rows";

// Written, not yet run.
const base: DetectionResult = {
  detectorVersion: "1.0.0",
  languages: [{ name: "typescript", fileCount: 12, confidence: "high", evidence: ["tsconfig.json"] }],
  frameworks: [{ name: "Next.js", language: "typescript", confidence: "medium", evidence: ["next.config.js"] }],
  packageManagers: [{ name: "pnpm", evidence: ["pnpm-lock.yaml"] }],
  infra: { docker: true, dockerCompose: false, terraform: false, kubernetes: false, githubActions: false, evidence: ["Dockerfile"] },
  monorepo: { isMonorepo: false, workspaces: [] },
  projectType: "web-app",
  stats: { filesScanned: 10, filesSkipped: 0 },
  unsupported: [{ name: "go", reason: "Go is not supported yet", evidence: ["main.go"] }],
  unknown: [{ note: "Could not classify vendor/" }],
};

describe("buildTechRows", () => {
  it("makes one row per detection, with evidence", () => {
    const rows = buildTechRows(base);
    expect(rows.map((r) => r.category)).toEqual(["Language", "Framework", "Package manager", "Infrastructure"]);
    expect(rows[3]!.evidence).toEqual(["Dockerfile"]);
  });
  it("does not invent a confidence for rows without one", () => {
    expect(buildTechRows(base).find((r) => r.category === "Package manager")!.confidence).toBeNull();
  });
  it("adds a monorepo row only for monorepos", () => {
    const rows = buildTechRows({ ...base, monorepo: { isMonorepo: true, workspaces: ["apps/*"] } });
    expect(rows.at(-1)!.category).toBe("Monorepo");
  });
});

describe("buildNotDetected", () => {
  it("lists unsupported and unknown items, never dropping either", () => {
    const items = buildNotDetected(base);
    expect(items.map((i) => i.kind)).toEqual(["unsupported", "unknown"]);
  });
  it("is empty only when the detector reported nothing", () => {
    expect(buildNotDetected({ ...base, unsupported: [], unknown: [] })).toEqual([]);
  });
});
