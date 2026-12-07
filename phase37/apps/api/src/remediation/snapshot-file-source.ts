// Port for reading files of an audited snapshot (a tar.gz in the 'workspaces' bucket, key tenants/{org}/snapshots/...).
// Remediation never writes to a snapshot: snapshots are immutable and patches are computed in memory.
import { Inject, Injectable } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { DbService } from '../db/db.service';
import { StorageService } from '../storage/storage.service';

export const SNAPSHOT_FILE_SOURCE = Symbol('SNAPSHOT_FILE_SOURCE');

export interface SnapshotFileSource {
  /**
   * Returns the text of each requested path (null when absent, too large, or not valid UTF-8 text).
   * The scope is ONE snapshot of ONE org; the implementation must verify that itself (never trust the caller's key).
   */
  readFiles(orgId: string, snapshotId: string, paths: readonly string[]): Promise<Map<string, string | null>>;
}

const MAX_FILE_BYTES = 400_000;

/** Reads a single pass over the archive and keeps only the requested files. Uses the `tar` package. */
@Injectable()
export class TarSnapshotFileSource implements SnapshotFileSource {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  async readFiles(orgId: string, snapshotId: string, paths: readonly string[]): Promise<Map<string, string | null>> {
    // The object key comes from the DB (RLS-scoped to the org), never from the request.
    const objectKey = await this.db.withTenant({ orgId, userId: '00000000-0000-0000-0000-000000000000' }, async (client) => {
      const r = await client.query<{ object_key: string }>('SELECT object_key FROM snapshots WHERE id = $1 AND org_id = $2', [snapshotId, orgId]);
      return r.rows[0]?.object_key ?? null;
    });
    const result = new Map<string, string | null>(paths.map((p) => [p, null]));
    if (!objectKey || paths.length === 0) return result;

    // TODO(pin on first install): add "tar" to apps/api (the worker already pins ^7.4.0). The Parser API below follows
    // node-tar v7 (named export `Parser`, 'entry' event with entry.path / entry.type / entry.on('data')); verify on install.
    const tar = (await import('tar')) as unknown as {
      Parser: new (opts?: object) => NodeJS.WritableStream & { on(ev: 'entry', cb: (e: TarEntry) => void): void };
    };
    const want = new Set(paths);
    const stream: Readable = (await this.storage.getObjectStream('workspaces', objectKey)) as Readable;

    await new Promise<void>((resolve, reject) => {
      const parser = new tar.Parser({ strict: false });
      parser.on('entry', (entry: TarEntry) => {
        // Normalise "./a/b" and an optional single top-level directory is NOT stripped: snapshots are written
        // with paths relative to the project root (see ingestion), so the finding's file_path matches directly.
        const p = entry.path.replace(/^\.\//, '');
        if (entry.type !== 'File' || !want.has(p)) {
          entry.resume();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let tooBig = false;
        entry.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_FILE_BYTES) tooBig = true;
          else chunks.push(c);
        });
        entry.on('end', () => {
          if (tooBig) return;
          const buf = Buffer.concat(chunks);
          // Binary content (NUL bytes) is not text we can patch.
          result.set(p, buf.includes(0) ? null : buf.toString('utf8'));
        });
      });
      parser.on('end', () => resolve());
      parser.on('error', reject);
      stream.on('error', reject);
      // node-tar's Parser detects and inflates gzip itself (TODO(pin on first install): confirm), so no gunzip here.
      stream.pipe(parser);
    });
    return result;
  }
}

interface TarEntry {
  path: string;
  type: string;
  resume(): void;
  on(ev: 'data', cb: (c: Buffer) => void): void;
  on(ev: 'end', cb: () => void): void;
}
