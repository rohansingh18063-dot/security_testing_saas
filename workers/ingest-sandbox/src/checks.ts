// Pure validation rules for hostile ZIP archives. No I/O here so every rule is unit-testable.
// Each check returns a Violation (or null when the entry is fine); callers decide how to abort.
import type { IngestLimits, RejectionCode } from '@audit/shared';

export interface Violation {
  code: RejectionCode;
  /** Plain-language detail. Never contains file contents. */
  detail: string;
  /** Archive entry the problem was found in (already made safe to print). */
  entry?: string;
}

/** Thrown to abort processing; carries the rejection to report. */
export class IngestRejection extends Error {
  constructor(public readonly violation: Violation) {
    super(`${violation.code}: ${violation.detail}`);
    this.name = 'IngestRejection';
  }
}

/** Ratio checks only apply from this size up: tiny repetitive files legitimately compress >100x. */
export const RATIO_MIN_BYTES = 1024 * 1024;
/** Raw central-directory entries are capped at this multiple of maxFiles (memory guard; excluded dirs count). */
export const RAW_ENTRY_CAP_FACTOR = 10;
/** Only stored (0) and deflate (8) are accepted; bzip2/lzma/etc. widen the attack surface. */
export const ALLOWED_METHODS: ReadonlySet<number> = new Set([0, 8]);

/** Directory/file names we never extract. Matched case-insensitively on any path segment. */
export const EXCLUDED_SEGMENTS: readonly string[] = ['.git', 'node_modules', '__macosx'];
export const EXCLUDED_BASENAMES: readonly string[] = ['.ds_store'];

// C0 controls (incl. NUL), DEL, C1 controls, and bidi override/isolate characters used for filename spoofing.
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

/** Makes an entry name safe to put in a message: control chars become '?', length capped. */
export function safeLabel(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '?');
  return cleaned.length > 200 ? `${cleaned.slice(0, 200)}...` : cleaned;
}

// ---------------------------------------------------------------------------------------------
// Names and paths
// ---------------------------------------------------------------------------------------------

export type NormalizeResult =
  | { ok: true; name: string; isDirectory: boolean }
  | { ok: false; violation: Violation };

/**
 * Validates and canonicalises an entry name to a relative, forward-slash path.
 * Rejects NUL/control chars, absolute paths, drive letters, '..' segments and backslash separators
 * (a Windows-style 'a\..\x' is classified as traversal, a plain 'a\b' as an invalid filename).
 * '.' segments and duplicate slashes are dropped ('./a//b' -> 'a/b').
 */
export function normalizeEntryName(raw: string): NormalizeResult {
  const entry = safeLabel(raw);
  const fail = (code: RejectionCode, detail: string): NormalizeResult => ({
    ok: false,
    violation: { code, detail, entry },
  });

  if (raw.length === 0) return fail('invalid_filename', 'An entry has an empty name.');
  if (FORBIDDEN_CHARS.test(raw)) {
    return fail('invalid_filename', 'A file name contains control or invisible characters.');
  }

  // Treat backslashes as separators for the dangerous-pattern checks, since Windows tools do.
  const slashed = raw.replace(/\\/g, '/');
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) {
    return fail('absolute_path', 'A file path is absolute (it starts with / or a drive letter).');
  }
  const segments = slashed.split('/');
  if (segments.includes('..')) {
    return fail('path_traversal', 'A file path tries to climb out of the project folder (..).');
  }
  if (raw.includes('\\')) {
    return fail('invalid_filename', 'A file name contains a backslash. Use / as the path separator.');
  }

  const kept = segments.filter((s) => s !== '' && s !== '.');
  if (kept.length === 0) return fail('invalid_filename', 'An entry has an empty name.');
  return { ok: true, name: kept.join('/'), isDirectory: slashed.endsWith('/') };
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * Names that are unsafe or ambiguous on Windows hosts (the tree may be handled by Windows tools):
 * reserved device names (CON, NUL, AUX, COM1... with or without an extension), trailing dot/space
 * (silently stripped by Win32, so 'a.txt.' would alias 'a.txt'), and < > : " | ? * (':' also opens
 * NTFS alternate data streams). Applied to entries that are actually extracted.
 */
export function checkWindowsNames(name: string): Violation | null {
  for (const seg of name.split('/')) {
    const base = seg.split('.')[0]!.replace(/[ ]+$/, '');
    if (WINDOWS_RESERVED.test(base)) {
      return { code: 'invalid_filename', detail: 'A file name is a reserved Windows device name (such as CON, NUL or AUX).', entry: safeLabel(name) };
    }
    if (/[. ]$/.test(seg)) {
      return { code: 'invalid_filename', detail: 'A file name ends with a dot or a space.', entry: safeLabel(name) };
    }
    if (/[<>:"|?*]/.test(seg)) {
      return { code: 'invalid_filename', detail: 'A file name contains a character that is not allowed on Windows (< > : " | ? *).', entry: safeLabel(name) };
    }
  }
  return null;
}

/** Number of path segments: 'a/b/c.txt' -> 3. */
export function pathDepth(name: string): number {
  return name.split('/').length;
}

/** Depth, total length and per-segment length limits (lengths in UTF-8 bytes, the filesystem's unit). */
export function checkPathLimits(name: string, limits: IngestLimits): Violation | null {
  const entry = safeLabel(name);
  if (pathDepth(name) > limits.maxPathDepth) {
    return { code: 'path_too_deep', detail: `A path is nested more than ${limits.maxPathDepth} folders deep.`, entry };
  }
  if (Buffer.byteLength(name, 'utf8') > limits.maxPathLength) {
    return { code: 'path_too_long', detail: `A path is longer than ${limits.maxPathLength} characters.`, entry };
  }
  for (const seg of name.split('/')) {
    if (Buffer.byteLength(seg, 'utf8') > limits.maxNameLength) {
      return { code: 'path_too_long', detail: `A file or folder name is longer than ${limits.maxNameLength} characters.`, entry };
    }
  }
  return null;
}

/** Key used to detect names that would collide on a case-insensitive / normalising filesystem. */
export function collisionKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

/**
 * Detects name collisions: same name twice, names differing only by case or Unicode normalisation
 * ('e'+U+0301 vs U+00E9), and a file that is also used as a folder ('a' and 'a/b').
 * Repeated directory entries are harmless and allowed.
 */
export class CollisionTracker {
  private readonly files = new Set<string>();
  private readonly dirs = new Set<string>();

  add(name: string, isDirectory: boolean): Violation | null {
    const key = collisionKey(name);
    const parts = key.split('/');
    const ancestors: string[] = [];
    for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));

    const bad = (): Violation => ({
      code: 'name_collision',
      detail: 'Two entries would end up with the same name (names are compared ignoring case and accents).',
      entry: safeLabel(name),
    });

    if (ancestors.some((a) => this.files.has(a))) return bad();
    if (isDirectory) {
      if (this.files.has(key)) return bad();
      this.dirs.add(key);
    } else {
      if (this.files.has(key) || this.dirs.has(key)) return bad();
      this.files.add(key);
    }
    for (const a of ancestors) this.dirs.add(a);
    return null;
  }
}

/** Why an entry is skipped (never extracted), or null. Returns the reason key used in excludedReasons. */
export function excludeReason(name: string): string | null {
  const segments = name.split('/');
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (EXCLUDED_SEGMENTS.includes(lower)) return lower === '__macosx' ? '__MACOSX' : lower;
  }
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (EXCLUDED_BASENAMES.includes(base)) return '.DS_Store';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Entry attributes
// ---------------------------------------------------------------------------------------------

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const SPECIAL_TYPES = new Set([0o020000 /* char dev */, 0o060000 /* block dev */, 0o010000 /* fifo */, 0o140000 /* socket */]);

/**
 * Looks at the unix mode stored in the high 16 bits of the external attributes.
 * Checked regardless of the "made by" host: we never create links, but a rejected symlink is a
 * clearer answer than silently flattening it into a file.
 */
export function checkEntryType(name: string, externalFileAttributes: number): Violation | null {
  const mode = (externalFileAttributes >>> 16) & 0xffff;
  const fmt = mode & S_IFMT;
  const entry = safeLabel(name);
  if (fmt === S_IFLNK) {
    return { code: 'symlink_entry', detail: 'The archive contains a symbolic link. Links are not allowed.', entry };
  }
  if (SPECIAL_TYPES.has(fmt)) {
    return { code: 'special_file', detail: 'The archive contains a device, pipe or socket file.', entry };
  }
  if (fmt !== 0 && fmt !== S_IFREG && fmt !== S_IFDIR) {
    return { code: 'special_file', detail: 'The archive contains an entry of an unknown file type.', entry };
  }
  return null;
}

/** General purpose flags: bit 0 = encrypted, bit 6 = strong encryption, bit 13 = masked local header (encrypted CD). */
export function isEncryptedFlags(flags: number): boolean {
  return (flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || (flags & 0x2000) !== 0;
}

export function checkEncryption(name: string, flags: number): Violation | null {
  return isEncryptedFlags(flags)
    ? { code: 'encrypted_entry', detail: 'The archive contains a password-protected entry.', entry: safeLabel(name) }
    : null;
}

export function checkCompressionMethod(name: string, method: number): Violation | null {
  return ALLOWED_METHODS.has(method)
    ? null
    : { code: 'unsupported_compression', detail: `Compression method ${method} is not supported (only stored and deflate).`, entry: safeLabel(name) };
}

// ---------------------------------------------------------------------------------------------
// Sizes (declared in the central directory, and again while streaming)
// ---------------------------------------------------------------------------------------------

/** Per-file declared size and compression ratio. Runs before any byte is extracted. */
export function checkDeclaredSizes(
  name: string,
  compressedSize: number,
  uncompressedSize: number,
  limits: IngestLimits,
): Violation | null {
  const entry = safeLabel(name);
  if (uncompressedSize > limits.maxFileBytes) {
    return { code: 'file_too_large', detail: `A file is larger than ${mb(limits.maxFileBytes)} MB.`, entry };
  }
  if (uncompressedSize >= RATIO_MIN_BYTES && uncompressedSize / Math.max(compressedSize, 1) > limits.maxRatio) {
    return { code: 'compression_ratio', detail: `A file expands more than ${limits.maxRatio}x when unpacked.`, entry };
  }
  return null;
}

/** Archive-wide declared totals: file count, total unpacked bytes, overall ratio. */
export function checkTotals(
  fileCount: number,
  totalUncompressed: number,
  totalCompressed: number,
  limits: IngestLimits,
): Violation | null {
  if (fileCount > limits.maxFiles) {
    return { code: 'too_many_files', detail: `The archive has more than ${limits.maxFiles} files.` };
  }
  if (totalUncompressed > limits.maxUncompressedBytes) {
    return { code: 'uncompressed_too_large', detail: `The archive unpacks to more than ${mb(limits.maxUncompressedBytes)} MB.` };
  }
  if (totalUncompressed >= RATIO_MIN_BYTES && totalUncompressed / Math.max(totalCompressed, 1) > limits.maxRatio) {
    return { code: 'compression_ratio', detail: `The archive expands more than ${limits.maxRatio}x when unpacked.` };
  }
  return null;
}

export function checkZipFileSize(sizeBytes: number, limits: IngestLimits): Violation | null {
  return sizeBytes > limits.maxZipBytes
    ? { code: 'zip_too_large', detail: `The ZIP file is larger than ${mb(limits.maxZipBytes)} MB.` }
    : null;
}

/**
 * Streaming guard: called as real bytes are produced. Declared sizes can lie, so we abort the moment
 * real output exceeds what the entry declared, the per-file limit, or the archive total.
 */
export function checkStreamProgress(p: {
  name: string;
  entryBytes: number;
  declaredBytes: number;
  totalBytes: number;
  limits: IngestLimits;
}): Violation | null {
  const entry = safeLabel(p.name);
  if (p.entryBytes > p.declaredBytes) {
    return { code: 'compression_ratio', detail: 'A file unpacked to more data than the archive declared for it.', entry };
  }
  if (p.entryBytes > p.limits.maxFileBytes) {
    return { code: 'file_too_large', detail: `A file is larger than ${mb(p.limits.maxFileBytes)} MB.`, entry };
  }
  if (p.totalBytes > p.limits.maxUncompressedBytes) {
    return { code: 'uncompressed_too_large', detail: `The archive unpacks to more than ${mb(p.limits.maxUncompressedBytes)} MB.` };
  }
  return null;
}

function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

// ---------------------------------------------------------------------------------------------
// Overlap and local-header consistency
// ---------------------------------------------------------------------------------------------

export interface ByteRange {
  name: string;
  offset: number;
  length: number;
}

/** Fixed part of a ZIP local file header. */
export const LOCAL_HEADER_SIZE = 30;
export const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** Smallest span an entry can occupy, known from the central directory alone. */
export function minLocalSpan(fileNameLength: number, compressedSize: number): number {
  return LOCAL_HEADER_SIZE + fileNameLength + compressedSize;
}

/**
 * Overlapping entries are the signature of "zip quine"-style bombs where many entries share the same
 * compressed bytes. Sort by offset; each range must end at or before the next one starts.
 */
export function findOverlap(ranges: readonly ByteRange[]): Violation | null {
  const sorted = [...ranges].sort((a, b) => a.offset - b.offset);
  for (let i = 0; i + 1 < sorted.length; i++) {
    const cur = sorted[i]!;
    const next = sorted[i + 1]!;
    if (cur.offset + cur.length > next.offset) {
      return {
        code: 'overlapping_entries',
        detail: 'Entries in the archive overlap each other, which is a sign of a crafted archive.',
        entry: safeLabel(next.name),
      };
    }
  }
  return null;
}

export interface LocalHeader {
  signature: number;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  nameLength: number;
  extraLength: number;
}

/** Parses the 30-byte fixed local header. Returns null when the buffer is too short. */
export function parseLocalHeader(buf: Uint8Array): LocalHeader | null {
  if (buf.length < LOCAL_HEADER_SIZE) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    signature: dv.getUint32(0, true),
    flags: dv.getUint16(6, true),
    method: dv.getUint16(8, true),
    compressedSize: dv.getUint32(18, true),
    uncompressedSize: dv.getUint32(22, true),
    nameLength: dv.getUint16(26, true),
    extraLength: dv.getUint16(28, true),
  };
}

export interface CentralMeta {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  fileNameLength: number;
}

/**
 * The central directory and the local header describe the same entry; extractors that trust
 * different copies can be tricked. Any disagreement rejects the archive.
 * @param localName decoded local name when it can be compared reliably (ASCII or UTF-8 flagged), else null.
 */
export function compareLocalHeader(local: LocalHeader | null, central: CentralMeta, localName: string | null): Violation | null {
  const entry = safeLabel(central.name);
  if (!local || local.signature !== LOCAL_HEADER_SIGNATURE) {
    return { code: 'not_a_zip', detail: 'The archive is damaged (an entry header is missing).', entry };
  }
  const mismatch = (what: string): Violation => ({
    code: 'overlapping_entries',
    detail: `The archive is inconsistent (${what} differs between its two directories).`,
    entry,
  });
  if (local.method !== central.method) return mismatch('compression method');
  if (isEncryptedFlags(local.flags) !== isEncryptedFlags(central.flags)) return mismatch('encryption flag');
  if (local.nameLength !== central.fileNameLength) return mismatch('file name length');
  if (localName !== null && localName !== central.name) return mismatch('file name');
  // Bit 3: sizes live in a trailing data descriptor, the local header holds zeros. 0xffffffff = zip64.
  const hasDescriptor = (local.flags & 0x0008) !== 0;
  if (!hasDescriptor) {
    if (local.compressedSize !== 0xffffffff && local.compressedSize !== central.compressedSize) return mismatch('compressed size');
    if (local.uncompressedSize !== 0xffffffff && local.uncompressedSize !== central.uncompressedSize) return mismatch('size');
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Manifest helpers and error mapping
// ---------------------------------------------------------------------------------------------

/** Plain code-point order, identical in every runtime (do not use localeCompare). */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The text whose sha256 is the contentHash: lines 'path\0sha256hex\n', sorted by path (hashed by the caller). */
export function contentHashInput(files: readonly { path: string; sha256: string }[]): string {
  return [...files]
    .sort((a, b) => comparePaths(a.path, b.path))
    .map((f) => `${f.path}\0${f.sha256}\n`)
    .join('');
}

/**
 * Maps an unexpected error to a rejection. Plain `Error`s without a code come from yauzl (bad archive);
 * zlib errors (Z_*) mean corrupt data; other coded errors are filesystem trouble on our side.
 */
export function classifyError(err: unknown): Violation {
  if (err instanceof IngestRejection) return err.violation;
  const e = err as { code?: unknown; message?: unknown; name?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  const msg = typeof e?.message === 'string' ? e.message : '';
  const corrupt: Violation = { code: 'not_a_zip', detail: 'The file is not a valid ZIP archive, or it is damaged or cut short.' };

  if (code.startsWith('Z_')) return corrupt;
  if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'EISDIR') {
    return { code: 'name_collision', detail: 'Two entries would end up with the same name or a file is also used as a folder.' };
  }
  if (code) return { code: 'internal_error', detail: 'The archive could not be processed.' };

  if (e?.name === 'Error') {
    if (/too many bytes/i.test(msg)) {
      return { code: 'compression_ratio', detail: 'A file unpacked to more data than the archive declared for it.' };
    }
    if (/absolute path/i.test(msg)) return { code: 'absolute_path', detail: 'A file path is absolute.' };
    if (/invalid relative path|invalid characters in fileName/i.test(msg)) {
      return { code: 'path_traversal', detail: 'A file path is not a safe relative path.' };
    }
    if (/unsupported compression/i.test(msg)) {
      return { code: 'unsupported_compression', detail: 'The archive uses an unsupported compression method.' };
    }
    if (/encrypted file/i.test(msg)) {
      return { code: 'encrypted_entry', detail: 'The archive contains a password-protected entry.' };
    }
    return corrupt;
  }
  return { code: 'internal_error', detail: 'The archive could not be processed.' };
}
