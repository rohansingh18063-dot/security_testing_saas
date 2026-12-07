// Flattens a DetectionResult into table rows for the Tech inventory page. Pure.

import type { DetectionResult } from "@audit/shared";

export interface TechRow {
  category: "Language" | "Framework" | "Package manager" | "Infrastructure" | "Monorepo";
  name: string;
  detail: string;
  /** null = the detector does not report a confidence for this kind of row (shown as such, not as high). */
  confidence: "high" | "medium" | "low" | null;
  evidence: string[];
}

const INFRA: ReadonlyArray<[keyof DetectionResult["infra"], string]> = [
  ["docker", "Docker"],
  ["dockerCompose", "Docker Compose"],
  ["terraform", "Terraform"],
  ["kubernetes", "Kubernetes"],
  ["githubActions", "GitHub Actions"],
];

export function buildTechRows(d: DetectionResult): TechRow[] {
  const rows: TechRow[] = [];
  for (const l of d.languages) {
    rows.push({ category: "Language", name: l.name, detail: `${l.fileCount.toLocaleString()} files`, confidence: l.confidence, evidence: l.evidence });
  }
  for (const f of d.frameworks) {
    rows.push({ category: "Framework", name: f.name, detail: `Used with ${f.language}`, confidence: f.confidence, evidence: f.evidence });
  }
  for (const p of d.packageManagers) {
    rows.push({ category: "Package manager", name: p.name, detail: "", confidence: null, evidence: p.evidence });
  }
  // Infra evidence is one shared list for all infra kinds, so it is attached to each detected kind.
  for (const [key, label] of INFRA) {
    if (d.infra[key] === true) rows.push({ category: "Infrastructure", name: label, detail: "", confidence: null, evidence: d.infra.evidence });
  }
  if (d.monorepo.isMonorepo) {
    rows.push({
      category: "Monorepo",
      name: "Workspaces",
      detail: `${d.monorepo.workspaces.length} workspace pattern(s)`,
      confidence: null,
      evidence: d.monorepo.workspaces,
    });
  }
  return rows;
}

export interface NotDetectedItem {
  kind: "unsupported" | "unknown";
  name: string;
  text: string;
  evidence: string[];
}

/** The explicit "we saw this but cannot assess it" block. Never dropped silently. */
export function buildNotDetected(d: DetectionResult): NotDetectedItem[] {
  return [
    ...d.unsupported.map((u): NotDetectedItem => ({ kind: "unsupported", name: u.name, text: u.reason, evidence: u.evidence })),
    ...d.unknown.map((u): NotDetectedItem => ({ kind: "unknown", name: "Unclassified", text: u.note, evidence: [] })),
  ];
}
