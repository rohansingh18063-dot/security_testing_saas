import type { ScannerAdapter } from '@audit/shared';
import { gitleaksAdapter } from '../gitleaks/src/adapter.js';
import { trivyAdapter } from '../trivy/src/adapter.js';
import { trivyConfigAdapter } from '../trivy/src/config-adapter.js';
import { semgrepAdapter } from '../semgrep/src/adapter.js';
import { qualityAdapter } from './quality-adapter.js';
import { apiRoutesAdapter } from './api-routes-adapter.js';

export { gitleaksAdapter, GITLEAKS_VERSION } from '../gitleaks/src/adapter.js';
export {
  trivyAdapter,
  TRIVY_VERSION,
  parseInventory,
  parseLicenses,
  ecosystemsFromResults,
} from '../trivy/src/adapter.js';
export type { InventoryPackage, DetectedEcosystem } from '../trivy/src/adapter.js';
export { trivyConfigAdapter } from '../trivy/src/config-adapter.js';
export {
  semgrepAdapter,
  isHardcodedSecretFinding,
  secretRuleSlug,
  toSecretsFinding,
  mergeSecretFindings,
} from '../semgrep/src/adapter.js';
export {
  qualityAdapter,
  parseQualityDocument,
  QUALITY_SCANNER_NAME,
  QUALITY_SCANNER_VERSION,
  LARGE_FILE_LINES,
  COMPLEX_FUNCTION_SCORE,
} from './quality-adapter.js';
export type { QualityDocument, QualityMetrics, QualityParseResult } from './quality-adapter.js';
export { parseArchitecture, ARCH_MAX_NODES, ARCH_MAX_EDGES, FOLDER_DEPTH } from './architecture-parse.js';
export type {
  ArchNode,
  ArchEdge,
  ArchGraphPart,
  ArchDiagram,
  ParsedArchitecture,
  ParseArchitectureOptions,
} from './architecture-parse.js';
export {
  apiRoutesAdapter,
  parseApiRoutes,
  API_ROUTES_SCANNER_NAME,
  API_ROUTES_ENDPOINT_CAP,
  DYNAMIC_PATH_LABEL,
  NO_AUTH_RULE_ID,
} from './api-routes-adapter.js';
export type { ExtractedEndpoint, ApiRoutesExtraction, ApiAuthHeuristic } from './api-routes-adapter.js';
export { toRelativePath } from './paths.js';
export type { CycloneDxSbom, CycloneDxComponent } from './sbom.js';

/** Registry of adapters keyed by scanner name. Keyed by adapter name. */
export const adapters: Record<string, ScannerAdapter> = {
  [gitleaksAdapter.name]: gitleaksAdapter,
  [trivyAdapter.name]: trivyAdapter,
  [trivyConfigAdapter.name]: trivyConfigAdapter,
  [semgrepAdapter.name]: semgrepAdapter,
  [qualityAdapter.name]: qualityAdapter,
  [apiRoutesAdapter.name]: apiRoutesAdapter,
};

export function getAdapter(name: string): ScannerAdapter | undefined {
  return adapters[name];
}
