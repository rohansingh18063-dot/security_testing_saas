const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PDF_CONTENT_TYPE = 'application/pdf';

/**
 * Key of a PDF in the 'reports' bucket: tenants/<orgId>/reports/<reportId>.pdf (same layout as reportObjectKey in
 * ../reports/report-keys.ts, which has a closed format map that does not list 'pdf' yet). Built only from two
 * validated UUIDs; throws otherwise. Stored in reports.object_key; downloads read it from that row.
 */
export function pdfReportObjectKey(orgId: string, reportId: string): string {
  if (typeof orgId !== 'string' || !UUID_RE.test(orgId)) throw new Error('orgId must be a UUID');
  if (typeof reportId !== 'string' || !UUID_RE.test(reportId)) throw new Error('reportId must be a UUID');
  return `tenants/${orgId.toLowerCase()}/reports/${reportId.toLowerCase()}.pdf`;
}

/** Built from a UUID and a fixed extension, so it needs no escaping in Content-Disposition. */
export function pdfFileName(reportId: string): string {
  if (!UUID_RE.test(reportId)) throw new Error('reportId must be a UUID');
  return `audit-report-${reportId.toLowerCase()}.pdf`;
}
