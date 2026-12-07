// Phase 1: read ONLY metadata (central directory + local headers) and vet every entry.
// Nothing is written to disk here. If this phase passes, extract.ts streams the bytes.
import { open } from 'node:fs/promises';
import type yauzl from 'yauzl';
import type { IngestLimits } from '@audit/shared';
import {
  CollisionTracker,
  IngestRejection,
  LOCAL_HEADER_SIZE,
  RAW_ENTRY_CAP_FACTOR,
  checkCompressionMethod,
  checkDeclaredSizes,
  checkEncryption,
  checkEntryType,
  checkPathLimits,
  checkTotals,
  checkWindowsNames,
  compareLocalHeader,
  excludeReason,
  findOverlap,
  minLocalSpan,
  normalizeEntryName,
  parseLocalHeader,
  safeLabel,
  type ByteRange,
  type Violation,
} from './checks.js';
import { openZip } from './extract.js';

export interface PlanEntry {
  /** Name exactly as stored in the archive (used to confirm the archive did not change). */
  fileName: string;
  /** Normalised, relative, forward-slash path. */
  name: string;
  isDirectory: boolean;
  /** Reason key when the entry is skipped (never extracted), else null. */
  excluded: string | null;
  offset: number;
  compressedSize: number;
  uncompressedSize: number;
  method: number;
  flags: number;
  fileNameLength: number;
  extraFieldLength: number;
}

function reject(v: Violation | null): void {
  if (v) throw new IngestRejection(v);
}

/** Builds the vetted entry list or throws IngestRejection / a raw yauzl error (see classifyError). */
export async function readPlan(zipPath: string, zipSize: number, limits: IngestLimits): Promise<PlanEntry[]> {
  // strictFileNames off here on purpose: we want OUR classification (path_traversal vs absolute_path ...)
  // rather than yauzl's generic error. validateEntrySizes is also off so an encrypted stored entry (12-byte header
  // makes sizes differ) is classified as encrypted_entry; stored-size consistency is checked below.
  // extract.ts re-opens with both strictness options on.
  const zip = await openZip(zipPath, false, false);
  try {
    if (zip.entryCount > limits.maxFiles * RAW_ENTRY_CAP_FACTOR) {
      throw new IngestRejection({ code: 'too_many_files', detail: `The archive has more than ${limits.maxFiles} files.` });
    }
    const entries = await collectEntries(zip, limits);
    await verifyLocalHeaders(zipPath, zipSize, entries);
    return entries;
  } finally {
    zip.close();
  }
}

function collectEntries(zip: yauzl.ZipFile, limits: IngestLimits): Promise<PlanEntry[]> {
  return new Promise((resolve, rejectP) => {
    const entries: PlanEntry[] = [];
    const collisions = new CollisionTracker();
    let fileCount = 0;
    let totalUncompressed = 0;
    let totalCompressed = 0;

    const onEntry = (e: yauzl.Entry): void => {
      const norm = normalizeEntryName(e.fileName);
      if (!norm.ok) throw new IngestRejection(norm.violation);

      reject(checkEntryType(norm.name, e.externalFileAttributes));
      reject(checkEncryption(norm.name, e.generalPurposeBitFlag));
      reject(checkCompressionMethod(norm.name, e.compressionMethod));
      if (e.compressionMethod === 0 && e.compressedSize !== e.uncompressedSize) {
        throw new IngestRejection({ code: 'not_a_zip', detail: 'A stored entry declares inconsistent sizes.', entry: safeLabel(norm.name) });
      }
      reject(checkPathLimits(norm.name, limits));
      reject(collisions.add(norm.name, norm.isDirectory));

      const excluded = excludeReason(norm.name);
      if (!excluded) reject(checkWindowsNames(norm.name));
      // Excluded entries are never read, so their sizes do not count; every integrity check above still applied.
      if (!excluded && !norm.isDirectory) {
        reject(checkDeclaredSizes(norm.name, e.compressedSize, e.uncompressedSize, limits));
        fileCount += 1;
        totalUncompressed += e.uncompressedSize;
        totalCompressed += e.compressedSize;
        reject(checkTotals(fileCount, totalUncompressed, totalCompressed, limits));
      }

      entries.push({
        fileName: e.fileName,
        name: norm.name,
        isDirectory: norm.isDirectory,
        excluded,
        offset: e.relativeOffsetOfLocalHeader,
        compressedSize: e.compressedSize,
        uncompressedSize: e.uncompressedSize,
        method: e.compressionMethod,
        flags: e.generalPurposeBitFlag,
        fileNameLength: e.fileNameLength,
        extraFieldLength: e.extraFieldLength,
      });
    };

    zip.on('error', rejectP);
    zip.on('end', () => resolve(entries));
    zip.on('entry', (e: yauzl.Entry) => {
      try {
        onEntry(e);
      } catch (err) {
        rejectP(err);
        return;
      }
      zip.readEntry();
    });
    zip.readEntry();
  });
}

/**
 * Cross-checks every central-directory record against its local header and looks for overlaps,
 * first using only central-directory data (cheap), then using the real local header lengths.
 */
async function verifyLocalHeaders(zipPath: string, zipSize: number, entries: readonly PlanEntry[]): Promise<void> {
  reject(
    findOverlap(
      entries.map<ByteRange>((e) => ({ name: e.name, offset: e.offset, length: minLocalSpan(e.fileNameLength, e.compressedSize) })),
    ),
  );

  const fh = await open(zipPath, 'r');
  try {
    const realRanges: ByteRange[] = [];
    const head = Buffer.alloc(LOCAL_HEADER_SIZE);
    for (const e of entries) {
      if (e.offset + LOCAL_HEADER_SIZE > zipSize) {
        throw new IngestRejection({ code: 'not_a_zip', detail: 'The archive is damaged (an entry points past the end of the file).', entry: safeLabel(e.name) });
      }
      const { bytesRead } = await fh.read(head, 0, LOCAL_HEADER_SIZE, e.offset);
      const local = parseLocalHeader(head.subarray(0, bytesRead));

      // Compare names only when the bytes decode unambiguously (ASCII, or UTF-8 flag bit 11).
      let localName: string | null = null;
      if (local && local.nameLength > 0 && local.nameLength <= 65535 && e.offset + LOCAL_HEADER_SIZE + local.nameLength <= zipSize) {
        const nameBuf = Buffer.alloc(local.nameLength);
        await fh.read(nameBuf, 0, local.nameLength, e.offset + LOCAL_HEADER_SIZE);
        const ascii = nameBuf.every((b) => b < 0x80);
        if (ascii || (local.flags & 0x0800) !== 0) localName = nameBuf.toString('utf8');
      }

      reject(
        compareLocalHeader(
          local,
          { name: e.fileName, flags: e.flags, method: e.method, compressedSize: e.compressedSize, uncompressedSize: e.uncompressedSize, fileNameLength: e.fileNameLength },
          localName,
        ),
      );

      const length = LOCAL_HEADER_SIZE + local!.nameLength + local!.extraLength + e.compressedSize;
      if (e.offset + length > zipSize) {
        throw new IngestRejection({ code: 'not_a_zip', detail: 'The archive is damaged or cut short (an entry runs past the end of the file).', entry: safeLabel(e.name) });
      }
      realRanges.push({ name: e.name, offset: e.offset, length });
    }
    reject(findOverlap(realRanges));
  } finally {
    await fh.close();
  }
}
