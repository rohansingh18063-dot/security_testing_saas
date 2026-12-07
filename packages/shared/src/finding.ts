// Shared contract (Sprint 0). Every scanner adapter outputs these shapes; the
// accuracy harness and the API read them. Extend additively; do not rename.

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Confidence = 'confirmed' | 'likely' | 'potential' | 'fp_candidate';

/** Audit module ids from Doc 03: "01" ... "21". */
export type ModuleId = string;

/** Dependency (module 05) details of a finding. Only module 05 findings may carry it. */
export interface FindingPackage {
  ecosystem: string; // 'npm' | 'pypi' | ...
  name: string;
  installedVersion: string;
  fixedVersion?: string | null;
  advisoryIds?: string[];
  cvssScore?: number | null;
}

/** Severity here is what the scanner reported. The severity engine (Sprint 6) computes the final one. */
export interface NormalizedFinding {
  scanner: string; // 'gitleaks' | 'trivy' | 'semgrep' | ...
  scannerVersion: string;
  ruleId: string;
  moduleId: ModuleId; // e.g. '06' secrets, '05' dependencies, '01' appsec, '13' infra
  title: string;
  description?: string;
  severity: Severity;
  confidence: Confidence;
  file?: string; // path relative to the scanned root, forward slashes
  line?: number; // 1-based
  endLine?: number;
  cwe?: string[]; // e.g. ['CWE-798']
  evidence?: { snippet?: string; masked: boolean }; // secrets MUST be masked
  package?: FindingPackage; // module 05 only
  fingerprint?: string; // filled by the normalizer in Sprint 6
  raw?: unknown; // original scanner record, for debugging only
}

export type ScannerRunStatus = 'completed' | 'error' | 'not_run';

export interface ScannerResult {
  scanner: string;
  scannerVersion: string;
  moduleId: ModuleId;
  status: ScannerRunStatus;
  findings: NormalizedFinding[];
  error?: string; // set when status is 'error'
  startedAt: string; // ISO 8601
  finishedAt: string; // ISO 8601
}

export interface AdapterContext {
  /** Absolute path of the directory that was scanned (used to relativize paths). */
  targetRoot: string;
}

/** Contract implemented once per scanner engine. Pure function: no I/O, no execution. */
export interface ScannerAdapter {
  readonly name: string;
  readonly moduleId: ModuleId;
  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[];
}
