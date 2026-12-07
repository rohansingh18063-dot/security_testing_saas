import type { ArchitectureEdgeDto, ArchitectureNodeDto, CodeQualityDto, ScannerAdapter } from '@audit/shared';

/**
 * The seam between this worker and the quality scanner package (workstream b2, workers/scanners).
 * b2 owns the real parsers; the runners depend only on the shapes below, and the single file
 * runners/quality/adapters.ts maps b2's export names to them. If b2 named things differently,
 * edit adapters.ts only.
 */

export type DiagramKey = 'folders' | 'modules' | 'system';
export const DIAGRAM_KEYS: readonly DiagramKey[] = ['folders', 'modules', 'system'];

export interface DiagramParts {
  nodes: ArchitectureNodeDto[];
  edges: ArchitectureEdgeDto[];
  truncated: boolean;
}
export type ArchitectureParts = Record<DiagramKey, DiagramParts>;

export interface QualityParts {
  metrics: CodeQualityDto['metrics'];
  truncated: boolean;
}

/** Pure parsers (no I/O) over the text of /out/quality.json and /out/architecture.json. */
export interface QualityParsers {
  /** Module 09 findings (circular dependency, very large file, very complex function). */
  qualityAdapter: ScannerAdapter;
  parseQualityMetrics(raw: string | object): QualityParts;
  parseArchitecture(raw: string | object): ArchitectureParts;
}
