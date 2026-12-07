// Streaming extraction of an already-vetted entry plan into outDir.
// Second line of defence: names are re-resolved against outDir, files are created with 'wx',
// real byte counts are enforced while streaming, and links are never created.
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import type { IngestLimits } from '@audit/shared';
import { IngestRejection, checkStreamProgress, safeLabel } from './checks.js';
import type { PlanEntry } from './plan.js';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Incremental CRC-32 (IEEE). Pass the previous return value to continue; start from 0. */
export function crc32Update(prev: number, chunk: Uint8Array): number {
  let c = ~prev >>> 0;
  for (let i = 0; i < chunk.length; i++) c = CRC_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

export interface ExtractedFile {
  path: string;
  size: number;
  sha256: string;
}

/** Opens a ZIP with yauzl using the safety options everywhere (strictness is relaxed only for planning). */
export function openZip(zipPath: string, strictFileNames: boolean, validateEntrySizes = true): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, autoClose: false, validateEntrySizes, decodeStrings: true, strictFileNames },
      (err, zip) => (err || !zip ? reject(err ?? new Error('could not open zip')) : resolve(zip)),
    );
  });
}

/**
 * Resolves an entry name under outDir and re-checks containment. normalizeEntryName already
 * rejected '..' and absolute names; this guards against anything that slipped through.
 */
export function safeJoin(outDir: string, name: string): string {
  const root = path.resolve(outDir);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const target = path.resolve(root, ...name.split('/'));
  if (!target.startsWith(prefix)) {
    throw new IngestRejection({
      code: 'path_traversal',
      detail: 'A file path resolves outside the extraction folder.',
      entry: safeLabel(name),
    });
  }
  return target;
}

function openRead(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => (err || !stream ? reject(err ?? new Error('no stream')) : resolve(stream)));
  });
}

/**
 * Extracts every non-excluded entry of `plan` (same order as the archive's central directory).
 * Throws IngestRejection (or a raw error for classifyError) on the first problem; the caller cleans outDir.
 */
export async function extractPlan(
  zipPath: string,
  outDir: string,
  plan: readonly PlanEntry[],
  limits: IngestLimits,
): Promise<ExtractedFile[]> {
  const zip = await openZip(zipPath, true);
  const files: ExtractedFile[] = [];
  let totalBytes = 0;

  const handle = async (entry: yauzl.Entry, index: number): Promise<void> => {
    const p = plan[index];
    // The archive must still be the one we validated (it could be swapped or the plan out of step).
    if (
      !p ||
      p.fileName !== entry.fileName ||
      p.offset !== entry.relativeOffsetOfLocalHeader ||
      p.compressedSize !== entry.compressedSize ||
      p.uncompressedSize !== entry.uncompressedSize
    ) {
      throw new IngestRejection({
        code: 'overlapping_entries',
        detail: 'The archive changed while it was being checked.',
        entry: safeLabel(entry.fileName),
      });
    }
    if (p.excluded) return;

    const target = safeJoin(outDir, p.name);
    if (p.isDirectory) {
      await mkdir(target, { recursive: true, mode: 0o755 });
      return;
    }
    await mkdir(path.dirname(target), { recursive: true, mode: 0o755 });

    const source = await openRead(zip, entry);
    const hash = createHash('sha256');
    let entryBytes = 0;
    let crc = 0;
    const guard = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        entryBytes += chunk.length;
        totalBytes += chunk.length;
        const v = checkStreamProgress({
          name: p.name,
          entryBytes,
          declaredBytes: p.uncompressedSize,
          totalBytes,
          limits,
        });
        if (v) return cb(new IngestRejection(v));
        hash.update(chunk);
        crc = crc32Update(crc, chunk);
        cb(null, chunk);
      },
    });
    // 'wx' = fail if the path exists (never overwrite, never follow a pre-existing link). Mode 0644: never executable.
    const sink = createWriteStream(target, { flags: 'wx', mode: 0o644 });
    await pipeline(source, guard, sink);

    if (entryBytes !== p.uncompressedSize) {
      throw new IngestRejection({
        code: 'not_a_zip',
        detail: 'A file is shorter than the archive declared (the archive is damaged).',
        entry: safeLabel(p.name),
      });
    }
    if (crc !== entry.crc32) {
      throw new IngestRejection({
        code: 'not_a_zip',
        detail: 'A file failed its integrity check (CRC-32 mismatch); the archive is damaged or tampered with.',
        entry: safeLabel(p.name),
      });
    }
    files.push({ path: p.name, size: entryBytes, sha256: hash.digest('hex') });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      let index = 0;
      zip.on('error', reject);
      zip.on('end', resolve);
      zip.on('entry', (entry: yauzl.Entry) => {
        handle(entry, index++).then(
          () => zip.readEntry(),
          (e) => reject(e),
        );
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  return files;
}
