import { Readable } from 'node:stream';
import { SnapshotManifestWriter, snapshotManifestKey } from './snapshot-manifest.writer';

const ORG = '11111111-1111-4111-8111-111111111111';
const SNAP = '99999999-9999-4999-8999-999999999991';
const h = (c: string) => c.repeat(64);

function setup(opts: { uploadFails?: boolean; insertFails?: boolean } = {}) {
  const sqls: string[] = [];
  const params: unknown[][] = [];
  const client = {
    query: jest.fn(async (sql: string, p: unknown[] = []) => {
      sqls.push(sql);
      params.push(p);
      if (opts.insertFails && sql.includes('INSERT INTO snapshot_manifests')) throw new Error('db');
      return { rows: [], rowCount: 1 };
    }),
  };
  let uploaded = '';
  const storage = {
    uploadStream: jest.fn(async (p: { body: Readable; key: string }) => {
      if (opts.uploadFails) throw new Error('s3 down');
      for await (const c of p.body) uploaded += c.toString();
      return { sizeBytes: uploaded.length, sha256: 'x' };
    }),
  };
  return { writer: new SnapshotManifestWriter(storage as never), client, storage, sqls, params, uploaded: () => uploaded };
}

describe('snapshotManifestKey', () => {
  it('is built from validated UUIDs under the tenant prefix', () => {
    expect(snapshotManifestKey(ORG, SNAP)).toBe(`tenants/${ORG}/snapshots/${SNAP}.files.json`);
    expect(() => snapshotManifestKey('../x', SNAP)).toThrow();
    expect(() => snapshotManifestKey(ORG, 'a/../b')).toThrow();
  });
});

describe('SnapshotManifestWriter.record', () => {
  const files = [
    { path: 'b.ts', sha256: h('2'), size: 2 },
    { path: 'a.ts', sha256: h('1'), size: 1 },
  ];

  it('uploads a sorted JSON array of {path, sha256, size} to the workspaces bucket, then inserts the row', async () => {
    const m = setup();
    expect(await m.writer.record(m.client as never, { orgId: ORG, snapshotId: SNAP, files })).toBe(true);
    expect(m.storage.uploadStream).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'workspaces', key: snapshotManifestKey(ORG, SNAP) }));
    expect(JSON.parse(m.uploaded())).toEqual([
      { path: 'a.ts', sha256: h('1'), size: 1 },
      { path: 'b.ts', sha256: h('2'), size: 2 },
    ]);
    const ins = m.sqls.findIndex((s) => s.includes('INSERT INTO snapshot_manifests'));
    expect(m.sqls[ins]).toMatch(/ON CONFLICT \(snapshot_id\) DO NOTHING/);
    expect(m.params[ins]).toEqual([SNAP, ORG, snapshotManifestKey(ORG, SNAP), 2]);
    expect(m.sqls[0]).toBe('SAVEPOINT snapshot_manifest');
    expect(m.sqls[m.sqls.length - 1]).toBe('RELEASE SAVEPOINT snapshot_manifest');
  });

  it('copies only the three contract fields (extra properties never reach storage)', async () => {
    const m = setup();
    await m.writer.record(m.client as never, { orgId: ORG, snapshotId: SNAP, files: [{ path: 'a', sha256: h('1'), size: 1, secret: 'x' } as never] });
    expect(m.uploaded()).not.toContain('secret');
  });

  it('never fails the ingest: an upload or insert error rolls back to the savepoint and returns false', async () => {
    for (const opts of [{ uploadFails: true }, { insertFails: true }]) {
      const m = setup(opts);
      expect(await m.writer.record(m.client as never, { orgId: ORG, snapshotId: SNAP, files })).toBe(false);
      expect(m.sqls).toContain('ROLLBACK TO SAVEPOINT snapshot_manifest');
      expect(m.sqls).not.toContain('RELEASE SAVEPOINT snapshot_manifest');
    }
  });

  it('skips (false, no storage call) when the list exceeds the entry cap', async () => {
    const m = setup();
    const tooMany = Array.from({ length: 50_001 }, (_, i) => ({ path: `f${i}`, sha256: h('1'), size: 1 }));
    expect(await m.writer.record(m.client as never, { orgId: ORG, snapshotId: SNAP, files: tooMany })).toBe(false);
    expect(m.storage.uploadStream).not.toHaveBeenCalled();
    expect(m.client.query).not.toHaveBeenCalled();
  });
});
