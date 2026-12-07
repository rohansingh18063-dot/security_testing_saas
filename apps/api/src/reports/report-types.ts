// Local aliases so the rest of the module does not depend on exact shared type spellings.
export type ReportFormat = 'html' | 'json' | 'csv';

/** Database row of `reports` (migration 0012), only the columns this module reads. */
export interface ReportRow {
  id: string;
  org_id: string;
  audit_id: string;
  format: ReportFormat;
  object_key: string;
  size_bytes: string | number;
  manifest_hash: string;
  created_at: Date;
  expires_at: Date;
  project_name?: string;
}

/** 5 minutes, per the signed-link contract. */
export const REPORT_LINK_TTL_SECONDS = 300;
/** Matches the CHECK on reports.size_bytes (50 MiB). */
export const MAX_REPORT_BYTES = 52_428_800;
