/**
 * The ONE place that names b2's exports (UNVERIFIED names: b2 was built in parallel).
 * Expected from '@audit/scanners' (shapes in runners/quality/types.ts):
 *   qualityAdapter        ScannerAdapter, moduleId '09'
 *   parseQualityMetrics   (raw: string | object) => QualityParts
 *   parseArchitecture     (raw: string | object) => ArchitectureParts
 * Any mismatch is a one-line change here.
 */
export { qualityAdapter, parseQualityMetrics, parseArchitecture } from '@audit/scanners';
