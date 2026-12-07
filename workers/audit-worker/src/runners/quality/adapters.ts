/**
 * The ONE place that maps the quality scanner package's exports (workers/scanners/src, workstream b2) to the
 * shapes the runners use (runners/quality/types.ts). Merge decision: b2 exports parseQualityDocument(raw, ctx)
 * and parseArchitecture(raw, options) with richer results, so thin mappings live here.
 * A tool that did not run is never turned into "no issues": the mapping throws and the runner reports a
 * 'tool' error (fixed message, parser text is never forwarded).
 */
import { parseArchitecture as parseArchitectureDoc, parseQualityDocument, qualityAdapter } from '@audit/scanners';
import type { ArchitectureParts, QualityParts } from './types.js';

export { qualityAdapter };

export function parseQualityMetrics(raw: string | object): QualityParts {
  const r = parseQualityDocument(raw, { targetRoot: '/scan' });
  if (!r.assessment.metrics || r.metrics === null) throw new Error('quality metrics not assessed');
  return { metrics: r.metrics, truncated: r.truncated };
}

export function parseArchitecture(raw: string | object): ArchitectureParts {
  const r = parseArchitectureDoc(raw, { targetRoot: '/scan' });
  if (!r.assessed) throw new Error('architecture not assessed');
  const part = (g: { nodes: ArchitectureParts['folders']['nodes']; edges: ArchitectureParts['folders']['edges']; truncated: boolean }) => ({
    nodes: g.nodes,
    edges: g.edges,
    truncated: g.truncated,
  });
  return { folders: part(r.folders), modules: part(r.modules), system: part(r.system) };
}
