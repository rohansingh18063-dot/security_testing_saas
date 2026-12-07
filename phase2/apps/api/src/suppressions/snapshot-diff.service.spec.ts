import { Readable } from 'node:stream';
import { NotFoundException } from '@nestjs/common';
import { SnapshotDiffService } from './snapshot-diff.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '44444444-4444-4444-8444-444444444444';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const BASE = '99999999-9999-4999-8999-999999999991';
const HEAD = '99999999-9999-4999-8999-999999999992';
const user = { orgId: ORG, userId: USER, role: 'member', sessionId: 's' } as never;
const h = (c: string) => c.repeat(64);
const keyFor = (id: string) => `tenants/${ORG}/snapshots/${id}.files.json`;

interface Script {
  lastSnapshot?: string | null;
  projectMissing?: boolean;
  snapshotMissing?: boolean;
  previous?: string | null;
  manifests?: { snapshot_id: string; files_object_key: string }[];
  objects?: Record<string, string | Error>;
}

function setup(s: Script) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM projects')) {
      return s.projectMissing ? { rows: [], rowCount: 0 } : { rows: [{ last_snapshot_id: s.lastSnapshot === undefined ? HEAD : s.lastSnapshot }], rowCount: 1 };
    }
    if (sql.includes('SELECT id, created_at FROM snapshots')) {
      return s.snapshotMissing ? { rows: [], rowCount: 0 } : { rows: [{ id: HEAD, created_at: new Date('2026-02-01') }], rowCount: 1 };
    }
    if (sql.includes('ORDER BY created_at DESC')) {
      const prev = s.previous === undefined ? BASE : s.previous;
      return { rows: prev ? [{ id: prev }] : [], rowCount: prev ? 1 : 0 };
    }
    if (sql.includes('SELECT 1 FROM snapshots')) return { rows: [], rowCount: s.snapshotMissing ? 0 : 1 };
    if (sql.includes('FROM snapshot_manifests')) return { rows: s.manifests ?? [], rowCount: (s.manifests ?? []).length };
    return { rows: [], rowCount: 0 };
  });
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn({ query })) };
  const fetched: string[] = [];
  const storage = {
    getObjectStream: jest.fn(async (_bucket: string, key: string) => {
      fetched.push(key);
      const o = s.objects?.[key];
      if (o === undefined || o instanceof Error) throw o ?? new Error('NoSuchKey');
      return Readable.from([Buffer.from(o)]);
    }),
  };
  return { svc: new SnapshotDiffService(db as never, storage as never), calls, fetched, storage };
}

const manifestsFor = (...ids: string[]) => ids.map((id) => ({ snapshot_id: id, files_object_key: keyFor(id) }));

describe('SnapshotDiffService', () => {
  it('diffs the stored file lists of the latest and the previous snapshot', async () => {
    const m = setup({
      manifests: manifestsFor(BASE, HEAD),
      objects: {
        [keyFor(BASE)]: JSON.stringify([{ path: 'a.ts', sha256: h('1'), size: 1 }, { path: 'b.ts', sha256: h('2'), size: 1 }]),
        [keyFor(HEAD)]: JSON.stringify([{ path: 'a.ts', sha256: h('1'), size: 1 }, { path: 'b.ts', sha256: h('3'), size: 1 }, { path: 'c.ts', sha256: h('4'), size: 1 }]),
      },
    });
    const r = await m.svc.diff(user, PROJECT);
    expect(r).toMatchObject({ available: true, baseSnapshotId: BASE, headSnapshotId: HEAD, changed: ['b.ts'], added: ['c.ts'], removed: [], unchangedCount: 1 });
  });

  it('takes object keys from snapshot_manifests only: the request supplies snapshot ids, never a key', async () => {
    const m = setup({
      manifests: manifestsFor(BASE, HEAD),
      objects: { [keyFor(BASE)]: '[]', [keyFor(HEAD)]: '[]' },
    });
    await m.svc.diff(user, PROJECT, BASE, HEAD);
    expect(m.fetched.sort()).toEqual([keyFor(BASE), keyFor(HEAD)].sort());
    // Ids and org are bound parameters of the manifest lookup.
    const q = m.calls.find((c) => c.sql.includes('FROM snapshot_manifests'))!;
    expect(q.params).toEqual([[BASE, HEAD], ORG]);
  });

  it('a snapshot without a recorded file list is "unavailable", never an empty diff', async () => {
    const noBase = await setup({ manifests: manifestsFor(HEAD) }).svc.diff(user, PROJECT);
    expect(noBase).toMatchObject({ available: false, reasonCode: 'no_file_list_for_base' });
    const noHead = await setup({ manifests: manifestsFor(BASE) }).svc.diff(user, PROJECT);
    expect(noHead).toMatchObject({ available: false, reasonCode: 'no_file_list_for_head' });
  });

  it('first upload (no previous snapshot) is reported as such', async () => {
    const r = await setup({ previous: null }).svc.diff(user, PROJECT);
    expect(r).toMatchObject({ available: false, reasonCode: 'no_previous_snapshot', baseSnapshotId: null });
  });

  it('a manifest key outside the tenant prefix is never fetched', async () => {
    const m = setup({
      manifests: [
        { snapshot_id: BASE, files_object_key: 'tenants/22222222-2222-4222-8222-222222222222/snapshots/x.files.json' },
        { snapshot_id: HEAD, files_object_key: keyFor(HEAD) },
      ],
      objects: { [keyFor(HEAD)]: '[]' },
    });
    const r = await m.svc.diff(user, PROJECT);
    expect(r).toMatchObject({ available: false, reasonCode: 'file_list_unreadable' });
    expect(m.fetched).not.toContain('tenants/22222222-2222-4222-8222-222222222222/snapshots/x.files.json');
  });

  it('missing object, invalid JSON and wrong shape are all "unreadable" (no exception, no leak)', async () => {
    for (const bad of [new Error('NoSuchKey'), 'not json', '{"a":1}', '[{"path":"a","sha256":"zz","size":1}]']) {
      const m = setup({ manifests: manifestsFor(BASE, HEAD), objects: { [keyFor(BASE)]: bad, [keyFor(HEAD)]: '[]' } });
      expect(await m.svc.diff(user, PROJECT)).toMatchObject({ available: false, reasonCode: 'file_list_unreadable' });
    }
  });

  it('404 for an unknown project, a snapshot of another project, or a project with no uploads', async () => {
    await expect(setup({ projectMissing: true }).svc.diff(user, PROJECT)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ snapshotMissing: true }).svc.diff(user, PROJECT, BASE, HEAD)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ lastSnapshot: null }).svc.diff(user, PROJECT)).rejects.toBeInstanceOf(NotFoundException);
  });
});
