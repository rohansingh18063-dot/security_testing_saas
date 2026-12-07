/**
 * TODO(Sprint 5): CycloneDX SBOM support.
 *
 * Plan: run `trivy fs --format cyclonedx --output /out/sbom.cdx.json /scan` (same sandbox and
 * pre-downloaded cache as the vulnerability scan), store the file next to the findings, and let
 * the Dependencies screen and the report read it. The adapter for it is not written yet.
 *
 * This type is a minimal subset of CycloneDX 1.5 so other code can reference it now.
 * Spec: https://cyclonedx.org/docs/1.5/json/
 */
export interface CycloneDxComponent {
  type: 'library' | 'application' | 'framework' | 'file' | string;
  name: string;
  version?: string;
  /** Package URL, e.g. "pkg:npm/lodash@4.17.20". */
  purl?: string;
  licenses?: Array<{ license?: { id?: string; name?: string } }>;
}

export interface CycloneDxSbom {
  bomFormat: 'CycloneDX';
  specVersion: string;
  serialNumber?: string;
  version: number;
  metadata?: { timestamp?: string; component?: CycloneDxComponent };
  components?: CycloneDxComponent[];
}
