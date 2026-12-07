import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import * as tar from 'tar';
import { INGEST_LIMITS } from '@audit/shared';

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

/** The parts of a tar entry the filter looks at (node-tar passes a ReadEntry). */
export interface ExtractEntry {
  type?: string;
  size?: number;
}

export interface ExtractLimits {
  maxEntries: number;
  maxTotalBytes: number;
}

export const DEFAULT_EXTRACT_LIMITS: ExtractLimits = {
  maxEntries: INGEST_LIMITS.maxFiles + 1, // +1 for the root './' entry
  maxTotalBytes: INGEST_LIMITS.maxUncompressedBytes,
};

const FILE_TYPES = new Set(['File', 'OldFile', 'ContiguousFile']);

export interface ExtractFilter {
  filter: (path: string, entry: ExtractEntry) => boolean;
  /** First violation seen, if any. Once set, every further entry is dropped. Check after extraction. */
  violation: () => string | null;
}

/**
 * Strict filter for node-tar's extract. The tarball is our own output but is treated as untrusted.
 * Allows regular files and directories only. Rejects (does not silently fix) absolute paths, '..'
 * segments, backslashes, NUL bytes and anything resolving outside `destDir`. A rejected entry makes
 * the whole extraction fail via violation(); node-tar's own preservePaths:false is a second layer.
 */
export function createExtractFilter(destDir: string, limits: ExtractLimits = DEFAULT_EXTRACT_LIMITS): ExtractFilter {
  const root = resolve(destDir);
  let violation: string | null = null;
  let entries = 0;
  let totalBytes = 0;

  const fail = (why: string): false => {
    violation ??= why;
    return false;
  };

  return {
    violation: () => violation,
    filter(path, entry) {
      if (violation) return false;

      entries += 1;
      if (entries > limits.maxEntries) return fail('too many entries');

      if (path.includes('\0') || path.includes('\\')) return fail('illegal character in path');
      if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return fail('absolute path');
      const segments = path.split('/').filter((s) => s !== '' && s !== '.');
      if (segments.includes('..')) return fail('path traversal');
      const target = resolve(root, ...segments);
      if (target !== root && !target.startsWith(root + sep)) return fail('path escapes workspace');

      const type = entry.type ?? 'File';
      if (type === 'Directory') return true;
      if (!FILE_TYPES.has(type)) return fail('unsupported entry type'); // symlink, hardlink, device, fifo...

      totalBytes += entry.size ?? 0;
      if (totalBytes > limits.maxTotalBytes) return fail('extracted size exceeds limit');
      return true;
    },
  };
}

/** Extracts a .tar.gz into destDir (must exist) under the strict filter; throws WorkspaceError on any violation. */
export async function extractSnapshot(
  tarPath: string,
  destDir: string,
  limits: ExtractLimits = DEFAULT_EXTRACT_LIMITS,
): Promise<void> {
  const f = createExtractFilter(destDir, limits);
  try {
    await pipeline(
      createReadStream(tarPath),
      tar.x({
        cwd: destDir,
        filter: (p, e) => f.filter(p, e as unknown as ExtractEntry),
        preservePaths: false,
        // Fixed modes: ignore whatever the archive says (no setuid/world-writable files).
        fmode: 0o644,
        dmode: 0o755,
        noChmod: false,
      }),
    );
  } catch (e) {
    if (f.violation()) throw new WorkspaceError(`snapshot rejected: ${f.violation()}`);
    throw e;
  }
  const v = f.violation();
  if (v) throw new WorkspaceError(`snapshot rejected: ${v}`);
}

class SizeCapError extends Error {}

function capStream(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > maxBytes) cb(new SizeCapError('download exceeded size cap'));
      else cb(null, chunk);
    },
  });
}

export interface Workspace {
  /** Downloads and extracts on first call; later calls return the same directory. */
  get(): Promise<string>;
  /** Removes everything. Safe to call when nothing was extracted. Always call in finally. */
  cleanup(): Promise<void>;
}

export interface WorkspaceOpts {
  s3: S3Client;
  bucket: string;
  objectKey: string;
  tmpRoot: string;
}

/** Lazy workspace: nothing is downloaded unless a runner asks for the directory. */
export function createWorkspace(o: WorkspaceOpts): Workspace {
  let tmp: string | null = null;
  let ready: Promise<string> | null = null;

  async function prepare(): Promise<string> {
    await mkdir(o.tmpRoot, { recursive: true, mode: 0o700 });
    tmp = await mkdtemp(join(o.tmpRoot, 'ws-'));
    await chmod(tmp, 0o700);

    const tarPath = join(tmp, 'snapshot.tar.gz');
    const obj = await o.s3.send(new GetObjectCommand({ Bucket: o.bucket, Key: o.objectKey }));
    if (!obj.Body) throw new WorkspaceError('snapshot object has no body');
    try {
      await pipeline(
        obj.Body as Readable,
        capStream(INGEST_LIMITS.maxZipBytes * 2), // compressed tarball; generous cap, real bound is the extract limits
        createWriteStream(tarPath, { mode: 0o600 }),
      );
    } catch (e) {
      if (e instanceof SizeCapError) throw new WorkspaceError('snapshot download exceeds size cap');
      throw e;
    }

    const dir = join(tmp, 'tree');
    await mkdir(dir, { mode: 0o700 });
    await extractSnapshot(tarPath, dir);
    await rm(tarPath, { force: true });
    return dir;
  }

  return {
    get() {
      ready ??= prepare();
      return ready;
    },
    async cleanup() {
      // Wait for an in-flight extraction so we do not delete under it, then remove.
      await ready?.catch(() => undefined);
      if (tmp) await rm(tmp, { recursive: true, force: true });
      tmp = null;
      ready = null;
    },
  };
}
