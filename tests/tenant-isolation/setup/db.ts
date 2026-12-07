import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set (see README.md)`);
  return v;
}

/** audit_migrator: owns the tables. Used ONLY for seeding and cleanup, never for assertions. */
export const migratorPool = new Pool({ connectionString: requireEnv('DATABASE_MIGRATION_URL'), max: 4 });
/** audit_app: the runtime role. Every assertion goes through this pool. */
export const appPool = new Pool({ connectionString: requireEnv('DATABASE_URL'), max: 4 });

export interface SeededOrg {
  orgId: string;
  userId: string;
  email: string;
  projectId: string;
  /** Upload that has a snapshot (status 'accepted', manifest set). */
  uploadId: string;
  /** Upload with no snapshot yet: lets snapshot INSERT tests avoid the upload_id UNIQUE constraint. */
  spareUploadId: string;
  snapshotId: string;
  /** Second snapshot of the same project that has NO snapshot_detections row (Sprint 3). */
  freshSnapshotId: string;
  /** Sprint 3: one 'queued' audit on snapshotId, with module '01' (pending), event seq 1 and a detection row for snapshotId. */
  auditId: string;
  auditModuleId: string;
  /** Sprint 4: one module-06 finding (evidence 'AKIA************') on auditId. */
  findingId: string;
  /** Sprint 5: one audit_dependencies row, one audit_artifacts row (SBOM) and one audit_dependency_scans row, all on auditId. */
  dependencyId: string;
  artifactId: string;
  sessionTokenHash: Buffer;
  sessionId: string;
}

/**
 * Creates one org + owner user (via auth_create_account), one project, one accepted upload
 * with a snapshot, one spare upload, and one session.
 * Seeding runs as audit_migrator, which owns the tables (FORCE RLS still applies to it,
 * so the project insert sets the tenant GUCs like the app would).
 */
export async function seedOrg(label: string): Promise<SeededOrg> {
  const suffix = randomBytes(6).toString('hex');
  const email = `iso-${label}-${suffix}@example.test`;
  const client = await migratorPool.connect();
  try {
    const acct = await client.query(
      'select user_id, org_id from auth_create_account($1, $2, $3)',
      [email, 'not-a-real-hash', `iso-org-${label}-${suffix}`],
    );
    const { user_id: userId, org_id: orgId } = acct.rows[0] as { user_id: string; org_id: string };

    await client.query('BEGIN');
    await client.query("select set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [orgId, userId]);
    const proj = await client.query(
      "insert into projects (org_id, name, source_type, created_by) values ($1, $2, 'zip', $3) returning id",
      [orgId, `iso-project-${label}-${suffix}`, userId],
    );
    const projectId = proj.rows[0].id as string;

    // One accepted upload with a manifest + snapshot, and one spare upload without a snapshot.
    const up = await client.query(
      `insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, sha256, object_key, manifest)
       values ($1::uuid, $2, $3, 'accepted', 'iso.zip', 10, decode(repeat('ab', 32), 'hex'), 'tenants/' || $1::uuid::text || '/uploads/iso-' || $4::text || '.zip',
               ('{"status":"accepted","files":[{"path":"secret-' || $4::text || '.txt","size":1,"sha256":"x"}]}')::jsonb)
       returning id`,
      [orgId, projectId, userId, suffix],
    );
    const spare = await client.query(
      `insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, object_key)
       values ($1::uuid, $2, $3, 'uploaded', 'iso-spare.zip', 10, 'tenants/' || $1::uuid::text || '/uploads/iso-spare-' || $4::text || '.zip')
       returning id`,
      [orgId, projectId, userId, suffix],
    );
    const snap = await client.query(
      `insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key)
       values ($1::uuid, $2, $3, decode(repeat('cd', 32), 'hex'), 1, 10, 'tenants/' || $1::uuid::text || '/snapshots/iso-' || $4::text || '.tar.gz')
       returning id`,
      [orgId, projectId, up.rows[0].id, suffix],
    );

    // Sprint 3 fixtures. A third upload + snapshot that has no detection row yet.
    const up3 = await client.query(
      `insert into uploads (org_id, project_id, created_by, status, original_filename, size_bytes, object_key)
       values ($1::uuid, $2, $3, 'uploaded', 'iso-fresh.zip', 10, 'tenants/' || $1::uuid::text || '/uploads/iso-fresh-' || $4::text || '.zip')
       returning id`,
      [orgId, projectId, userId, suffix],
    );
    const snap2 = await client.query(
      `insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key)
       values ($1::uuid, $2, $3, decode(repeat('ce', 32), 'hex'), 1, 10, 'tenants/' || $1::uuid::text || '/snapshots/iso-fresh-' || $4::text || '.tar.gz')
       returning id`,
      [orgId, projectId, up3.rows[0].id, suffix],
    );
    // The marker lets cross-tenant tests check that detection JSON never leaks.
    await client.query(
      `insert into snapshot_detections (snapshot_id, org_id, detector_version, detected)
       values ($1, $2, 'iso-test', ('{"marker":"iso-detect-' || $3::text || '"}')::jsonb)`,
      [snap.rows[0].id, orgId, suffix],
    );
    const aud = await client.query(
      `insert into audits (org_id, project_id, snapshot_id, created_by, profile, status, plan)
       values ($1, $2, $3, $4, 'quick', 'queued', '{}'::jsonb) returning id`,
      [orgId, projectId, snap.rows[0].id, userId],
    );
    const mod = await client.query(
      "insert into audit_modules (org_id, audit_id, module_id) values ($1, $2, '01') returning id",
      [orgId, aud.rows[0].id],
    );
    await client.query(
      "insert into audit_events (org_id, audit_id, seq, type, payload) values ($1, $2, 1, 'audit.queued', '{}'::jsonb)",
      [orgId, aud.rows[0].id],
    );
    // Sprint 4: one module-06 finding with the fixed mask (migration: audit_findings).
    const fnd = await client.query(
      `insert into audit_findings (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, severity, confidence, file_path, line, evidence_masked)
       values ($1, $2, '06', 'gitleaks', 'iso-test', 'aws-access-token', 'AWS access key in file', 'high', 'likely', 'src/seed-' || $3::text || '.env', 1, 'AKIA************')
       returning id`,
      [orgId, aud.rows[0].id, suffix],
    );
    // Sprint 5 (migration 0009): inventory row, SBOM reference and scan context on the same audit.
    const dep = await client.query(
      `insert into audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, licenses, file_path)
       values ($1, $2, 'npm', 'iso-seed-pkg', '1.0.0', 'direct', '{MIT}', 'package-lock.json') returning id`,
      [orgId, aud.rows[0].id],
    );
    const art = await client.query(
      `insert into audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
       values ($1::uuid, $2, 'sbom_cyclonedx', 'tenants/' || $1::uuid::text || '/audits/' || $2::uuid::text || '/sbom.cdx.json', 10, decode(repeat('ab', 32), 'hex'))
       returning id`,
      [orgId, aud.rows[0].id],
    );
    await client.query(
      `insert into audit_dependency_scans (audit_id, org_id, scanner, scanner_version, db_updated_at, db_downloaded_at, db_version, ecosystems)
       values ($1, $2, 'trivy', 'iso-test', now(), now(), 2, '[{"name":"npm","assessed":true}]'::jsonb)`,
      [aud.rows[0].id, orgId],
    );
    await client.query('COMMIT');

    const tokenHash = randomBytes(32);
    const sess = await client.query(
      "select auth_create_session($1, $2, $3, now() + interval '1 day', null, 'isolation-test') as id",
      [userId, orgId, tokenHash],
    );
    return {
      orgId,
      userId,
      email,
      projectId,
      uploadId: up.rows[0].id,
      spareUploadId: spare.rows[0].id,
      snapshotId: snap.rows[0].id,
      freshSnapshotId: snap2.rows[0].id,
      auditId: aud.rows[0].id,
      auditModuleId: mod.rows[0].id,
      findingId: fnd.rows[0].id,
      dependencyId: dep.rows[0].id,
      artifactId: art.rows[0].id,
      sessionTokenHash: tokenHash,
      sessionId: sess.rows[0].id,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface Outcome {
  rows: Record<string, unknown>[];
  rowCount: number;
  /** Set when Postgres raised an error (RLS violation, cast failure, permission denied...). */
  error?: { code?: string; message: string };
}

/** Which tenant context to apply. `null` = set nothing at all. */
export interface Ctx {
  orgId: string | null;
  userId?: string | null;
}

/**
 * BEGIN; set_config (transaction-local); run one statement as audit_app; ROLLBACK.
 * Never commits, so assertions cannot pollute each other. Errors are returned, not thrown,
 * because "denied with an error" and "zero rows" are both valid isolation outcomes.
 */
export async function runAs(
  orgId: string | null,
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<Outcome> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    if (orgId !== null) {
      await client.query("select set_config('app.current_org_id', $1, true)", [orgId]);
    }
    if (userId !== null) {
      await client.query("select set_config('app.current_user_id', $1, true)", [userId]);
    }
    try {
      const res = await client.query(sql, params);
      return { rows: res.rows, rowCount: res.rowCount ?? 0 };
    } catch (e) {
      const err = e as { code?: string; message: string };
      return { rows: [], rowCount: 0, error: { code: err.code, message: err.message } };
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** Runs a catalog/function query as audit_migrator (read-only inspection). */
export async function asMigrator<T extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await migratorPool.query(sql, params);
  return res.rows as T[];
}

export const newUuid = (): string => randomUUID();

export async function closePools(): Promise<void> {
  await Promise.all([appPool.end(), migratorPool.end()]);
}
