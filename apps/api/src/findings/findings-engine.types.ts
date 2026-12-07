/** Local response type for POST /v1/findings/bulk-acknowledge (the shared contract defines only the request). */
export interface BulkAcknowledgeResponse {
  /** Findings moved to "acknowledged". */
  acknowledged: number;
  /** Ids that were not visible, or whose current status does not allow acknowledging. Nothing else is changed. */
  skipped: number;
}

/** Row shape of the findings table joined with the project name (snake_case as returned by pg). */
export interface FindingRow {
  id: string;
  project_id: string;
  project_name: string;
  module_id: string;
  rule_id: string;
  title: string;
  description: string | null;
  severity: string;
  severity_basis: unknown;
  confidence: string;
  status: string;
  file_path: string | null;
  line: number | null;
  first_detected_at: Date | string;
  last_detected_at: Date | string;
  standards: unknown;
  cwe: string[] | null;
  package_ecosystem: string | null;
  package_name: string | null;
  installed_version: string | null;
  fixed_version: string | null;
  reopen_count: number;
  accepted_until: Date | string | null;
}

export interface OccurrenceRow {
  audit_id: string;
  file_path: string | null;
  line: number | null;
  detected_at: Date | string;
}

export interface EventRow {
  id: string | number;
  type: string;
  actor_user_id: string | null;
  justification: string | null;
  payload: unknown;
  created_at: Date | string;
}
