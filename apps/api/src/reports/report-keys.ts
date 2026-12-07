import type { ReportFormat } from './report-types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Closed map: the extension and content type come from the format, never from a request string. */
export const REPORT_FORMAT_INFO: Record<ReportFormat, { ext: string; contentType: string }> = {
  html: { ext: 'html', contentType: 'text/html; charset=utf-8' },
  json: { ext: 'json', contentType: 'application/json; charset=utf-8' },
  csv: { ext: 'csv', contentType: 'text/csv; charset=utf-8' },
};

/**
 * Key of a report object in the 'reports' bucket: tenants/<orgId>/reports/<reportId>.<ext>
 * Built only from two validated UUIDs and a format from the closed map above; throws otherwise.
 * (Same rule as uploadKey / auditArtifactKey.) The key is stored in reports.object_key at creation
 * and downloads read it from that row, never from request input.
 */
export function reportObjectKey(orgId: string, reportId: string, format: ReportFormat): string {
  if (typeof orgId !== 'string' || !UUID_RE.test(orgId)) throw new Error('orgId must be a UUID');
  if (typeof reportId !== 'string' || !UUID_RE.test(reportId)) throw new Error('reportId must be a UUID');
  if (!Object.prototype.hasOwnProperty.call(REPORT_FORMAT_INFO, format)) throw new Error('unknown report format');
  return `tenants/${orgId.toLowerCase()}/reports/${reportId.toLowerCase()}.${REPORT_FORMAT_INFO[format].ext}`;
}
