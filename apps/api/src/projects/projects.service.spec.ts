import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import type { AuthUser } from '../auth';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PID = '33333333-3333-4333-8333-333333333333';
const user: AuthUser = { userId: USER, orgId: ORG, role: 'owner', sessionId: 's1' };

const projectRow = (over: Record<string, unknown> = {}) => ({
  id: PID,
  name: 'Shop',
  description: null,
  source_type: 'zip',
  created_at: new Date('2026-01-01T00:00:00Z'),
  u_id: null, u_project_id: null, u_status: null, u_filename: null, u_size: null, u_sha: null,
  u_rejection_code: null, u_rejection_detail: null, u_created_at: null,
  s_id: null, s_hash: null, s_file_count: null, s_total_bytes: null, s_created_at: null,
  ...over,
});

// Fake DbService; `script` maps a SQL fragment to rows (or an Error to throw).
function makeDb(script: Record<string, unknown[] | Error>) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    for (const [frag, out] of Object.entries(script)) {
      if (sql.includes(frag)) {
        if (out instanceof Error) throw out;
        return { rows: out };
      }
    }
    return { rows: [] };
  });
  const withTenant = jest.fn(async (_ctx: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query }));
  return { db: { withTenant }, query, withTenant };
}

describe('ProjectsService', () => {
  it('create inserts with bound params, audits, and returns a ProjectDto', async () => {
    const m = makeDb({ 'INSERT INTO projects': [{ id: PID }], 'FROM projects p': [projectRow()] });
    const dto = await new ProjectsService(m.db as never).create(user, { name: 'Shop' });
    expect(m.withTenant).toHaveBeenCalledWith({ orgId: ORG, userId: USER }, expect.any(Function));
    const ins = m.query.mock.calls.find((c) => c[0].includes('INSERT INTO projects'))!;
    expect(ins[1]).toEqual([ORG, 'Shop', null, USER]);
    const audit = m.query.mock.calls.find((c) => c[0].includes('INSERT INTO audit_log'))!;
    expect(audit[1]).toEqual(expect.arrayContaining(['project.created', PID]));
    expect(dto).toMatchObject({ id: PID, name: 'Shop', sourceType: 'zip', latestUpload: null, snapshot: null });
  });

  it('maps a unique violation to 409 project_name_taken', async () => {
    const dup = Object.assign(new Error('dup'), { code: '23505' });
    const m = makeDb({ 'INSERT INTO projects': dup });
    const p = new ProjectsService(m.db as never).create(user, { name: 'Shop' });
    await expect(p).rejects.toBeInstanceOf(ConflictException);
    await expect(p).rejects.toMatchObject({ response: { code: 'project_name_taken' } });
  });

  it('rethrows other database errors unchanged', async () => {
    const boom = Object.assign(new Error('boom'), { code: '08006' });
    const m = makeDb({ 'INSERT INTO projects': boom });
    await expect(new ProjectsService(m.db as never).create(user, { name: 'Shop' })).rejects.toBe(boom);
  });

  it('get maps latest upload and snapshot (bigint strings become numbers)', async () => {
    const row = projectRow({
      u_id: 'u1', u_project_id: PID, u_status: 'accepted', u_filename: 'a.zip', u_size: '1234', u_sha: 'ab12',
      u_created_at: new Date('2026-01-02T00:00:00Z'),
      s_id: 's1', s_hash: 'cd34', s_file_count: 7, s_total_bytes: '99', s_created_at: new Date('2026-01-03T00:00:00Z'),
    });
    const m = makeDb({ 'FROM projects p': [row] });
    const dto = await new ProjectsService(m.db as never).get(user, PID);
    expect(dto.latestUpload).toMatchObject({ id: 'u1', sizeBytes: 1234, sha256Hex: 'ab12', status: 'accepted' });
    expect(dto.snapshot).toEqual({ id: 's1', contentHash: 'cd34', fileCount: 7, totalBytes: 99, createdAt: '2026-01-03T00:00:00.000Z' });
  });

  it('get returns 404 when RLS hides the project (other org) or it does not exist', async () => {
    const m = makeDb({});
    await expect(new ProjectsService(m.db as never).get(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('list returns { projects } and never builds SQL from input', async () => {
    const m = makeDb({ 'FROM projects p': [projectRow(), projectRow({ id: 'x', name: 'B' })] });
    const res = await new ProjectsService(m.db as never).list(user);
    expect(res.projects).toHaveLength(2);
    expect(m.query.mock.calls.every((c) => !c[0].includes(ORG))).toBe(true);
  });

  it('listUploads is 404 for a project the caller cannot see', async () => {
    const m = makeDb({});
    await expect(new ProjectsService(m.db as never).listUploads(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('getUpload is 404 when missing', async () => {
    const m = makeDb({});
    await expect(new ProjectsService(m.db as never).getUpload(user, PID)).rejects.toBeInstanceOf(NotFoundException);
  });
});
