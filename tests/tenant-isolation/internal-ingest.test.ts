import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePools, runAs, seedOrg, type SeededOrg } from './setup/db';

/**
 * Simulates the DB pattern of POST /v1/internal/ingest/result.
 *
 * That endpoint has no session. It verifies the signed job token, which yields
 * { orgId, uploadId }, then runs DbService.withTenant(orgId, SYSTEM_USER_UUID, ...) and
 * updates the upload (and inserts the snapshot). RLS must confine that to the token's org
 * even if the endpoint were handed another org's upload id.
 */

// Placeholder acting user for system work (no users row). RLS keys on org only, so the value
// is irrelevant to isolation; it only has to parse as a uuid.
const SYSTEM_USER_UUID = '00000000-0000-0000-0000-000000000000';

let A: SeededOrg;
let B: SeededOrg;

beforeAll(async () => {
  A = await seedOrg('ingest-a');
  B = await seedOrg('ingest-b');
});
afterAll(closePools);

const MARK_ACCEPTED =
  "update uploads set status = 'accepted', rejection_code = null, manifest = '{\"status\":\"accepted\"}'::jsonb where id = $1 returning id, org_id, status";

describe('internal ingest result: system context stays inside the token org', () => {
  it('org A system context can update org A upload', async () => {
    const out = await runAs(A.orgId, SYSTEM_USER_UUID, MARK_ACCEPTED, [A.spareUploadId]);
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
    expect(out.rows[0]).toMatchObject({ org_id: A.orgId, status: 'accepted' });
  });

  it('org A system context can record a rejection on its upload', async () => {
    const out = await runAs(
      A.orgId,
      SYSTEM_USER_UUID,
      "update uploads set status = 'rejected', rejection_code = 'path_traversal', rejection_detail = 'x' where id = $1",
      [A.spareUploadId],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it('org A system context can insert a snapshot for its own upload', async () => {
    const out = await runAs(
      A.orgId,
      SYSTEM_USER_UUID,
      `insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key)
       values ($1, $2, $3, decode(repeat('01', 32), 'hex'), 1, 1, 'tenants/iso/snapshots/sys.tar.gz')`,
      [A.orgId, A.projectId, A.spareUploadId],
    );
    expect(out.error, out.error?.message).toBeUndefined();
    expect(out.rowCount).toBe(1);
  });

  it("org A system context cannot update org B's upload (zero rows)", async () => {
    const out = await runAs(A.orgId, SYSTEM_USER_UUID, MARK_ACCEPTED, [B.spareUploadId]);
    expect(out.error === undefined ? out.rowCount : 0).toBe(0);
  });

  it("org A system context cannot reject org B's upload, and B's row is unchanged", async () => {
    const hit = await runAs(
      A.orgId,
      SYSTEM_USER_UUID,
      "update uploads set status = 'rejected', rejection_code = 'malware_detected' where id = $1",
      [B.spareUploadId],
    );
    expect(hit.error === undefined ? hit.rowCount : 0).toBe(0);
    // Every runAs rolls back, so verify from B's own context that nothing leaked into the seed state.
    const check = await runAs(B.orgId, SYSTEM_USER_UUID, 'select status from uploads where id = $1', [B.spareUploadId]);
    expect(check.rows[0]?.status).toBe('uploaded');
  });

  it("org A system context cannot insert a snapshot into org B (WITH CHECK)", async () => {
    const out = await runAs(
      A.orgId,
      SYSTEM_USER_UUID,
      `insert into snapshots (org_id, project_id, upload_id, content_hash, file_count, total_bytes, object_key)
       values ($1, $2, $3, decode(repeat('02', 32), 'hex'), 1, 1, 'tenants/iso/snapshots/evil.tar.gz')`,
      [B.orgId, B.projectId, B.spareUploadId],
    );
    expect(out.error !== undefined || out.rowCount === 0).toBe(true);
  });

  it('no tenant context at all: the update touches nothing', async () => {
    const out = await runAs(null, null, MARK_ACCEPTED, [A.spareUploadId]);
    expect(out.error === undefined ? out.rowCount : 0).toBe(0);
  });

  it('a snapshot written by the system context cannot be altered afterwards', async () => {
    const out = await runAs(A.orgId, SYSTEM_USER_UUID, 'update snapshots set file_count = 999 where id = $1', [A.snapshotId]);
    expect(out.error, 'UPDATE on snapshots must be a permission error').toBeDefined();
  });
});
