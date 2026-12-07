const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fixed object names a scanner may store per audit. A closed list: no caller-chosen file name reaches a key. */
export type AuditArtifactName = 'sbom.cdx.json';
const ARTIFACT_NAMES: readonly string[] = ['sbom.cdx.json'];

/**
 * Key of a per-audit artifact in the 'reports' bucket:
 *   tenants/<orgId>/audits/<auditId>/<name>
 * Built only from validated UUIDs and a fixed name (same rule as uploadKey/snapshotKey in storage.service.ts).
 * Throws on anything else; callers must not turn a request value into `name`.
 */
export function auditArtifactKey(orgId: string, auditId: string, name: AuditArtifactName): string {
  if (typeof orgId !== 'string' || !UUID_RE.test(orgId)) throw new Error('orgId must be a UUID');
  if (typeof auditId !== 'string' || !UUID_RE.test(auditId)) throw new Error('auditId must be a UUID');
  if (!ARTIFACT_NAMES.includes(name)) throw new Error('unknown artifact name');
  return `tenants/${orgId.toLowerCase()}/audits/${auditId.toLowerCase()}/${name}`;
}
