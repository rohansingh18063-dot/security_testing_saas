// Safety check and manifest for a checked-out GitHub tree (Phase 2). The tree is HOSTILE input, exactly like
// an uploaded ZIP: it was written by git from an attacker-controlled repository.
//
// Same rules as the ZIP validator (workers/ingest-sandbox): path syntax, depth and length limits,
// name collisions, Windows-unsafe names, excluded folders (.git, node_modules, ...), per-file / total size
// and file-count limits (INGEST_LIMITS), and the SAME content-hash text ('path\0sha256hex\n' sorted by path).
// Differences that follow from the source being a directory instead of an archive:
//   - symlinks and special files (devices, pipes, sockets) are SKIPPED and COUNTED (excludedReasons keys
//     'symlink' and 'special_file'), not rejected: git repositories legitimately contain symlinks.
//     They are never followed, never hashed, never packed.
//   - an excluded folder (node_modules, .git, ...) is skipped WITHOUT being walked and counted once
//     (the ZIP validator counts each file inside it). This bounds the work a hostile repo can cause.
//   - nothing is deleted from the tree: the tarball is built from the accepted file list only, so excluded
//     content never reaches the snapshot (see packAcceptedFiles).
//
// All filesystem access goes through TreeFs so tests can model symlinks and special files on any OS.
import { createHash } from 'node:crypto';
import { constants as fsConstants, createWriteStream } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as tar from 'tar';
import {
  CollisionTracker,
  INGEST_LIMITS,
  checkPathLimits,
  checkWindowsNames,
  comparePaths,
  contentHashInput,
  excludeReason,
  normalizeEntryName,
  safeLabel,
  type IngestLimits,
  type IngestManifest,
  type IngestViolation,
} from '@audit/shared';

/** Raw directory entries are capped at this multiple of maxFiles (memory guard), as in the ZIP validator. */
export const RAW_ENTRY_CAP_FACTOR = 10;

export type TreeEntryKind = 'file' | 'dir' | 'symlink' | 'other';

export interface TreeFs {
  readdir(dir: string): Promise<string[]>;
  /** lstat semantics: a symlink is reported as 'symlink' and never followed. */
  lstat(p: string): Promise<{ kind: TreeEntryKind; size: number }>;
  /**
   * Streams the file once, returning its real size and sha256. Must throw TreeLimitError as soon as the real
   * size exceeds maxBytes (a size read by lstat can lie if the file grows) and must refuse non-regular files.
   */
  hashFile(p: string, maxBytes: number): Promise<{ sha256: string; size: number }>;
}

/** Thrown by TreeFs.hashFile when a file is larger than allowed. */
export class TreeLimitError extends Error {
  constructor(readonly violation: IngestViolation) {
    super(violation.code);
    this.name = 'TreeLimitError';
  }
}

export const nodeTreeFs: TreeFs = {
  readdir: (dir) => readdir(dir),
  async lstat(p) {
    const st = await lstat(p);
    const kind: TreeEntryKind = st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
    return { kind, size: st.size };
  },
  async hashFile(p, maxBytes) {
    // O_NOFOLLOW (POSIX) makes open() fail if the path became a symlink after the lstat. It is undefined on
    // Windows, where the check below (fstat on the opened handle) still refuses non-regular files.
    const fh = await open(p, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const st = await fh.stat();
      if (!st.isFile()) throw new TreeLimitError({ code: 'special_file', detail: 'An entry is not a regular file.', entry: safeLabel(p) });
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of fh.createReadStream({ autoClose: false })) {
        const buf = chunk as Buffer;
        size += buf.length;
        if (size > maxBytes) {
          throw new TreeLimitError({ code: 'file_too_large', detail: `A file is larger than ${Math.floor(maxBytes / 1048576)} MB.`, entry: safeLabel(p) });
        }
        hash.update(buf);
      }
      return { sha256: hash.digest('hex'), size };
    } finally {
      await fh.close();
    }
  },
};

export interface TreeScanResult {
  manifest: IngestManifest;
  /** Relative, forward-slash paths of the accepted regular files, sorted. The ONLY things to pack. Empty when rejected. */
  files: string[];
}

class Rejection extends Error {
  constructor(readonly violation: IngestViolation) {
    super(violation.code);
  }
}

function rejected(v: IngestViolation): TreeScanResult {
  return {
    manifest: {
      status: 'rejected',
      rejection: { code: v.code, detail: v.detail, ...(v.entry ? { entry: v.entry } : {}) },
      stats: { fileCount: 0, totalBytes: 0, excludedCount: 0, excludedReasons: {} },
      files: [],
    },
    files: [],
  };
}

const check = (v: IngestViolation | null): void => {
  if (v) throw new Rejection(v);
};

/**
 * Walks `treeDir` and returns the manifest. Never throws for hostile CONTENT (it returns a rejected manifest);
 * it throws only for filesystem trouble on our side (for example an unreadable directory), which the caller
 * reports as an error, not as a rejection.
 */
export async function scanTree(
  treeDir: string,
  opts: { limits?: Partial<IngestLimits>; fs?: TreeFs } = {},
): Promise<TreeScanResult> {
  const limits: IngestLimits = { ...INGEST_LIMITS, ...opts.limits };
  const fs = opts.fs ?? nodeTreeFs;
  const files: { path: string; size: number; sha256: string }[] = [];
  const excludedReasons: Record<string, number> = {};
  let excludedCount = 0;
  const exclude = (reason: string): void => {
    excludedCount += 1;
    excludedReasons[reason] = (excludedReasons[reason] ?? 0) + 1;
  };

  const collisions = new CollisionTracker();
  const rawCap = limits.maxFiles * RAW_ENTRY_CAP_FACTOR;
  let rawEntries = 0;
  let totalBytes = 0;

  try {
    const stack: { abs: string; rel: string }[] = [{ abs: treeDir, rel: '' }];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      const names = (await fs.readdir(dir.abs)).sort(comparePaths);
      for (const name of names) {
        rawEntries += 1;
        if (rawEntries > rawCap) {
          throw new Rejection({ code: 'too_many_files', detail: `The repository has more than ${limits.maxFiles} files.` });
        }
        const rel = dir.rel === '' ? name : `${dir.rel}/${name}`;
        const abs = path.join(dir.abs, name);
        const st = await fs.lstat(abs);

        // Links and special files are skipped and counted, never followed. Checked before anything that
        // could walk into them, and before name checks (a skipped entry is never kept, so its name is moot).
        if (st.kind === 'symlink') {
          exclude('symlink');
          continue;
        }
        if (st.kind === 'other') {
          exclude('special_file');
          continue;
        }

        // Name rules. A readdir name never contains '/', so normalising must be the identity; if it is not,
        // something is wrong (control characters, backslash, '..') and we reject like the ZIP validator.
        const norm = normalizeEntryName(rel);
        if (!norm.ok) throw new Rejection(norm.violation);
        if (norm.name !== rel) {
          throw new Rejection({ code: 'invalid_filename', detail: 'A file name is not a plain relative name.', entry: safeLabel(rel) });
        }
        const isDir = st.kind === 'dir';
        check(checkPathLimits(rel, limits));
        check(collisions.add(rel, isDir));

        const excluded = excludeReason(rel);
        if (excluded) {
          exclude(excluded); // not walked, not hashed
          continue;
        }
        check(checkWindowsNames(rel));

        if (isDir) {
          stack.push({ abs, rel });
          continue;
        }

        // Regular file. Declared (lstat) limits first, then real bytes while hashing.
        if (st.size > limits.maxFileBytes) {
          throw new Rejection({ code: 'file_too_large', detail: `A file is larger than ${Math.floor(limits.maxFileBytes / 1048576)} MB.`, entry: safeLabel(rel) });
        }
        if (files.length + 1 > limits.maxFiles) {
          throw new Rejection({ code: 'too_many_files', detail: `The repository has more than ${limits.maxFiles} files.` });
        }
        if (totalBytes + st.size > limits.maxUncompressedBytes) {
          throw new Rejection({ code: 'uncompressed_too_large', detail: `The repository is larger than ${Math.floor(limits.maxUncompressedBytes / 1048576)} MB.` });
        }
        let hashed: { sha256: string; size: number };
        try {
          hashed = await fs.hashFile(abs, limits.maxFileBytes);
        } catch (e) {
          if (e instanceof TreeLimitError) throw new Rejection(e.violation);
          throw e;
        }
        totalBytes += hashed.size;
        if (totalBytes > limits.maxUncompressedBytes) {
          throw new Rejection({ code: 'uncompressed_too_large', detail: `The repository is larger than ${Math.floor(limits.maxUncompressedBytes / 1048576)} MB.` });
        }
        files.push({ path: rel, size: hashed.size, sha256: hashed.sha256 });
      }
    }
  } catch (e) {
    if (e instanceof Rejection) return rejected(e.violation);
    throw e;
  }

  if (files.length === 0) {
    return rejected({
      code: 'empty_archive',
      detail: excludedCount > 0 ? 'The repository only contains files we skip (such as .git, node_modules or links).' : 'The repository has no files in it.',
    });
  }

  files.sort((a, b) => comparePaths(a.path, b.path));
  // Same algorithm as the ZIP validator: sha256 over 'path\0sha256hex\n' lines sorted by path.
  const contentHash = createHash('sha256').update(contentHashInput(files)).digest('hex');
  return {
    manifest: {
      status: 'accepted',
      stats: { fileCount: files.length, totalBytes, excludedCount, excludedReasons },
      contentHash,
      files,
    },
    files: files.map((f) => f.path),
  };
}

/**
 * Packs ONLY the accepted files into a gzip tarball (what the audit workspace later extracts, with a strict
 * filter that allows regular files and directories only). Directory entries are not written; extraction
 * creates parents.
 * Every path gets a './' prefix: node-tar treats a list entry that starts with '@' as "append this archive",
 * and a repository file may legitimately be named '@something'.
 */
export async function packAcceptedFiles(treeDir: string, destPath: string, files: readonly string[]): Promise<void> {
  const stream = tar.create(
    {
      cwd: treeDir,
      gzip: true,
      portable: true, // strips uid/gid and other host-specific metadata
      noDirRecurse: true,
      // node-tar passes an lstat-based Stats object; anything that is not a plain file is dropped even if the
      // list was wrong (defence in depth).
      filter: ((_p: string, st: { isFile(): boolean }) => st.isFile()) as unknown as NonNullable<Parameters<typeof tar.create>[0]['filter']>,
    },
    files.map((f) => `./${f}`),
  );
  await pipeline(stream, createWriteStream(destPath, { mode: 0o600 }));
}
