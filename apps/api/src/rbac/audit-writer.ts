import type { PoolClient } from 'pg';

/**
 * Appends one row to audit_log (append-only for audit_app: SELECT+INSERT grants only, 0003).
 * Must be called with the SAME client as the change it records, so the change and its log row commit
 * or roll back together: there is no change without an entry.
 *
 * Metadata is a structural summary (ids, role names, permission ids, changed field NAMES). As defence in
 * depth the writer drops any key that looks like a secret and truncates long strings, so a future caller
 * cannot accidentally log a client secret, token, code or verifier.
 */
const SENSITIVE_KEY = /secret|token|password|passwd|code|verifier|nonce|authorization|cookie|key/i;
const MAX_STR = 300;

export function scrubMetadata(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY.test(k)) continue;
    out[k] = scrubValue(v, 0);
  }
  return out;
}

function scrubValue(v: unknown, depth: number): unknown {
  if (typeof v === 'string') return v.length > MAX_STR ? `${v.slice(0, MAX_STR)}...` : v;
  if (Array.isArray(v)) return depth > 2 ? [] : v.slice(0, 100).map((x) => scrubValue(x, depth + 1));
  if (v && typeof v === 'object') {
    if (depth > 2) return {};
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!SENSITIVE_KEY.test(k)) o[k] = scrubValue(x, depth + 1);
    }
    return o;
  }
  return v;
}

export type AuditEntry = {
  orgId: string;
  actorUserId: string;
  /** e.g. 'rbac.role_created', 'sso.config_updated', 'mfa_policy.updated' */
  action: string;
  resourceType: string;
  /** Must be a uuid or null (audit_log.resource_id is uuid). */
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
};

export async function writeAudit(client: PoolClient, e: AuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (org_id, actor_user_id, actor_type, action, resource_type, resource_id, ip, metadata)
     VALUES ($1::uuid, $2::uuid, 'user', $3::text, $4::text, $5::uuid, $6::inet, $7::jsonb)`,
    [
      e.orgId,
      e.actorUserId,
      e.action,
      e.resourceType,
      e.resourceId ?? null,
      e.ip ?? null,
      JSON.stringify(scrubMetadata(e.metadata ?? {})),
    ],
  );
}
