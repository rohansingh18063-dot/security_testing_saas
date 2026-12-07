import { describe, expect, it } from 'vitest';
import type { IngestLimits } from '@audit/shared';
import {
  CollisionTracker,
  classifyError,
  checkCompressionMethod,
  checkDeclaredSizes,
  checkEncryption,
  checkEntryType,
  checkPathLimits,
  checkStreamProgress,
  checkTotals,
  checkZipFileSize,
  compareLocalHeader,
  comparePaths,
  contentHashInput,
  excludeReason,
  findOverlap,
  IngestRejection,
  normalizeEntryName,
  parseLocalHeader,
  pathDepth,
  safeLabel,
  type CentralMeta,
} from './checks.js';

// Local copy of the contract values so these tests do not need @audit/shared built.
const L: IngestLimits = {
  maxZipBytes: 104857600,
  maxUncompressedBytes: 524288000,
  maxFiles: 20000,
  maxFileBytes: 52428800,
  maxRatio: 100,
  maxPathDepth: 40,
  maxPathLength: 255,
  maxNameLength: 255,
};
const MB = 1024 * 1024;

describe('normalizeEntryName', () => {
  const ok: [string, string, boolean][] = [
    ['a.txt', 'a.txt', false],
    ['src/app/main.ts', 'src/app/main.ts', false],
    ['src/', 'src', true],
    ['./a/b.txt', 'a/b.txt', false],
    ['a//b.txt', 'a/b.txt', false],
    ['a/./b', 'a/b', false],
    ['..foo/bar', '..foo/bar', false], // a segment that merely starts with dots is fine
    ['a/b..c', 'a/b..c', false],
    ['日本語/ファイル.txt', '日本語/ファイル.txt', false],
  ];
  it.each(ok)('accepts %j', (raw, name, isDirectory) => {
    expect(normalizeEntryName(raw)).toEqual({ ok: true, name, isDirectory });
  });

  const bad: [string, string][] = [
    ['../x', 'path_traversal'],
    ['..', 'path_traversal'],
    ['a/../../x', 'path_traversal'],
    ['a/b/../../../x', 'path_traversal'],
    ['a/..', 'path_traversal'],
    ['a\\..\\x', 'path_traversal'],
    ['..\\x', 'path_traversal'],
    ['/etc/passwd', 'absolute_path'],
    ['//server/share/x', 'absolute_path'],
    ['\\\\server\\share\\x', 'absolute_path'],
    ['\\x', 'absolute_path'],
    ['C:\\x', 'absolute_path'],
    ['c:/x', 'absolute_path'],
    ['C:x', 'absolute_path'],
    ['a\\b', 'invalid_filename'],
    ['', 'invalid_filename'],
    ['/', 'absolute_path'],
    ['./', 'invalid_filename'],
    ['.', 'invalid_filename'],
    ['x\0y', 'invalid_filename'],
    ['x\0', 'invalid_filename'],
    ['..\0/x', 'invalid_filename'], // control char wins: the name is garbage either way
    ['a\nb', 'invalid_filename'],
    ['a\tb', 'invalid_filename'],
    ['a\x7fb', 'invalid_filename'],
    ['a\u0085b', 'invalid_filename'],
    ['evil\u202Egnp.exe', 'invalid_filename'], // right-to-left override spoofing
  ];
  it.each(bad)('rejects %j as %s', (raw, code) => {
    const r = normalizeEntryName(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.violation.code).toBe(code);
  });

  it('never leaks control characters into the reported entry', () => {
    const r = normalizeEntryName('x\0y');
    if (r.ok) throw new Error('expected rejection');
    expect(r.violation.entry).toBe('x?y');
  });
});

describe('safeLabel', () => {
  it('replaces control characters and truncates long names', () => {
    expect(safeLabel('a\u0000b\nc')).toBe('a?b?c');
    expect(safeLabel('x'.repeat(500)).length).toBeLessThan(210);
  });
});

describe('pathDepth and checkPathLimits', () => {
  it('counts segments', () => {
    expect(pathDepth('a')).toBe(1);
    expect(pathDepth('a/b/c.txt')).toBe(3);
  });

  it('allows exactly the depth limit and rejects one more', () => {
    const at = Array.from({ length: 40 }, () => 'd').join('/');
    const over = `${at}/d`;
    expect(checkPathLimits(at, L)).toBeNull();
    expect(checkPathLimits(over, L)?.code).toBe('path_too_deep');
  });

  it('allows a 255-byte path and rejects 256', () => {
    // Segments stay well under maxNameLength so only the total length is being tested.
    const mk = (last: number): string => ['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(last)].join('/');
    expect(mk(53).length).toBe(255);
    expect(checkPathLimits(mk(53), L)).toBeNull();
    expect(mk(54).length).toBe(256);
    expect(checkPathLimits(mk(54), L)?.code).toBe('path_too_long');
  });

  it('limits a single name to 255 bytes', () => {
    expect(checkPathLimits('a'.repeat(255), L)).toBeNull();
    expect(checkPathLimits('a'.repeat(256), { ...L, maxPathLength: 1000 })?.code).toBe('path_too_long');
  });

  it('measures length in UTF-8 bytes, not characters', () => {
    // 128 two-byte characters = 256 bytes
    expect(checkPathLimits('é'.repeat(128), { ...L, maxPathLength: 1000 })?.code).toBe('path_too_long');
  });
});

describe('CollisionTracker', () => {
  it('detects exact duplicates', () => {
    const t = new CollisionTracker();
    expect(t.add('a.txt', false)).toBeNull();
    expect(t.add('a.txt', false)?.code).toBe('name_collision');
  });

  it('detects case-only differences', () => {
    const t = new CollisionTracker();
    expect(t.add('README.md', false)).toBeNull();
    expect(t.add('readme.MD', false)?.code).toBe('name_collision');
    expect(t.add('Dir/File', false)).toBeNull();
    expect(t.add('dir/file', false)?.code).toBe('name_collision');
  });

  it('detects Unicode normalisation collisions (NFC vs NFD)', () => {
    const nfc = '\u00e9.txt'; // e-acute, one code point
    const nfd = 'e\u0301.txt'; // e + combining acute
    expect(nfc).not.toBe(nfd);
    const t = new CollisionTracker();
    expect(t.add(nfc, false)).toBeNull();
    expect(t.add(nfd, false)?.code).toBe('name_collision');
  });

  it('detects a file reused as a folder, in either order', () => {
    const a = new CollisionTracker();
    expect(a.add('a', false)).toBeNull();
    expect(a.add('a/b', false)?.code).toBe('name_collision');
    const b = new CollisionTracker();
    expect(b.add('a/b', false)).toBeNull();
    expect(b.add('a', false)?.code).toBe('name_collision');
  });

  it('allows repeated directory entries and files inside them', () => {
    const t = new CollisionTracker();
    expect(t.add('src', true)).toBeNull();
    expect(t.add('src', true)).toBeNull();
    expect(t.add('src/a.ts', false)).toBeNull();
    expect(t.add('src/b.ts', false)).toBeNull();
  });

  it('treats a directory entry vs an equal file name as a collision', () => {
    const t = new CollisionTracker();
    expect(t.add('x', false)).toBeNull();
    expect(t.add('X', true)?.code).toBe('name_collision');
  });
});

describe('excludeReason', () => {
  const cases: [string, string | null][] = [
    ['.git/config', '.git'],
    ['sub/.git/HEAD', '.git'],
    ['node_modules/x/index.js', 'node_modules'],
    ['a/node_modules/b.js', 'node_modules'],
    ['__MACOSX/._a', '__MACOSX'],
    ['.DS_Store', '.DS_Store'],
    ['a/b/.DS_Store', '.DS_Store'],
    ['.gitignore', null],
    ['.github/workflows/ci.yml', null],
    ['src/node_modules_helper.ts', null],
    ['src/index.ts', null],
  ];
  it.each(cases)('%s -> %s', (name, reason) => {
    expect(excludeReason(name)).toBe(reason);
  });
});

describe('checkEntryType (unix mode in the high 16 bits)', () => {
  const attr = (mode: number): number => (mode << 16) >>> 0;
  const cases: [string, number, string | null][] = [
    ['regular file 0644', attr(0o100644), null],
    ['regular executable 0755', attr(0o100755), null],
    ['directory', attr(0o040755), null],
    ['no unix mode (DOS archive)', 0, null],
    ['DOS directory bit only', 0x10, null],
    ['symlink', attr(0o120777), 'symlink_entry'],
    ['character device', attr(0o020666), 'special_file'],
    ['block device', attr(0o060660), 'special_file'],
    ['fifo', attr(0o010644), 'special_file'],
    ['socket', attr(0o140755), 'special_file'],
  ];
  it.each(cases)('%s', (_label, attrs, code) => {
    expect(checkEntryType('x', attrs)?.code ?? null).toBe(code);
  });
});

describe('encryption and compression method', () => {
  it.each([
    [0x0000, false],
    [0x0800, false], // UTF-8 names flag only
    [0x0008, false], // data descriptor only
    [0x0001, true], // encrypted
    [0x0040, true], // strong encryption
    [0x0041, true],
    [0x2000, true], // masked local headers
  ])('flags 0x%s encrypted=%s', (flags, enc) => {
    expect(checkEncryption('x', flags)?.code ?? null).toBe(enc ? 'encrypted_entry' : null);
  });

  it.each([
    [0, true],
    [8, true],
    [1, false],
    [9, false], // deflate64
    [12, false], // bzip2
    [14, false], // lzma
    [93, false], // zstd
    [99, false], // AES marker
  ])('method %i allowed=%s', (method, allowed) => {
    expect(checkCompressionMethod('x', method)?.code ?? null).toBe(allowed ? null : 'unsupported_compression');
  });
});

describe('declared size limits', () => {
  it('rejects a file over the per-file limit, accepts exactly the limit', () => {
    expect(checkDeclaredSizes('f', 10 * MB, L.maxFileBytes, L)).toBeNull();
    expect(checkDeclaredSizes('f', 10 * MB, L.maxFileBytes + 1, L)?.code).toBe('file_too_large');
  });

  it('rejects an entry whose ratio exceeds 100x, but only for sizeable files', () => {
    expect(checkDeclaredSizes('f', 1000, 10 * MB, L)?.code).toBe('compression_ratio');
    expect(checkDeclaredSizes('f', 524288, 50 * MB, L)).toBeNull(); // exactly 100x
    expect(checkDeclaredSizes('f', 524287, 50 * MB, L)?.code).toBe('compression_ratio'); // just over
    expect(checkDeclaredSizes('f', 10, 100 * 1024, L)).toBeNull(); // tiny file, ignored
    expect(checkDeclaredSizes('f', 0, 0, L)).toBeNull(); // empty file
  });

  it('treats zero compressed bytes with real size as a bomb', () => {
    expect(checkDeclaredSizes('f', 0, 5 * MB, L)?.code).toBe('compression_ratio');
  });

  it('checks totals: count, bytes, ratio', () => {
    expect(checkTotals(20000, 100 * MB, 50 * MB, L)).toBeNull();
    expect(checkTotals(20001, 1, 1, L)?.code).toBe('too_many_files');
    expect(checkTotals(1, L.maxUncompressedBytes + 1, L.maxUncompressedBytes, L)?.code).toBe('uncompressed_too_large');
    expect(checkTotals(5, 200 * MB, 1 * MB, L)?.code).toBe('compression_ratio');
  });

  it('checks the zip file size', () => {
    expect(checkZipFileSize(L.maxZipBytes, L)).toBeNull();
    expect(checkZipFileSize(L.maxZipBytes + 1, L)?.code).toBe('zip_too_large');
  });
});

describe('checkStreamProgress (real bytes beat declared sizes)', () => {
  const base = { name: 'f', declaredBytes: 1000, totalBytes: 0, limits: L };
  it('passes while real bytes stay within the declaration', () => {
    expect(checkStreamProgress({ ...base, entryBytes: 1000, totalBytes: 1000 })).toBeNull();
  });
  it('aborts as soon as an entry exceeds its declared size', () => {
    expect(checkStreamProgress({ ...base, entryBytes: 1001, totalBytes: 1001 })?.code).toBe('compression_ratio');
  });
  it('aborts on the per-file limit even if the declaration lied upward', () => {
    const v = checkStreamProgress({ ...base, declaredBytes: 10 ** 12, entryBytes: L.maxFileBytes + 1, totalBytes: L.maxFileBytes + 1 });
    expect(v?.code).toBe('file_too_large');
  });
  it('aborts when the running total passes the archive limit', () => {
    const v = checkStreamProgress({ ...base, entryBytes: 10, totalBytes: L.maxUncompressedBytes + 1 });
    expect(v?.code).toBe('uncompressed_too_large');
  });
});

describe('findOverlap', () => {
  const r = (name: string, offset: number, length: number) => ({ name, offset, length });
  it('accepts back-to-back and gapped entries regardless of input order', () => {
    expect(findOverlap([r('b', 100, 50), r('a', 0, 100), r('c', 200, 10)])).toBeNull();
  });
  it('rejects an entry that runs into the next', () => {
    expect(findOverlap([r('a', 0, 101), r('b', 100, 50)])?.code).toBe('overlapping_entries');
  });
  it('rejects two entries at the same offset (shared compressed data)', () => {
    expect(findOverlap([r('a', 0, 100), r('b', 0, 100)])?.code).toBe('overlapping_entries');
  });
  it('handles empty and single lists', () => {
    expect(findOverlap([])).toBeNull();
    expect(findOverlap([r('a', 5, 5)])).toBeNull();
  });
});

describe('local header comparison', () => {
  const central: CentralMeta = { name: 'a.txt', flags: 0, method: 8, compressedSize: 10, uncompressedSize: 20, fileNameLength: 5 };
  const local = { signature: 0x04034b50, flags: 0, method: 8, compressedSize: 10, uncompressedSize: 20, nameLength: 5, extraLength: 0 };

  it('accepts a matching header', () => {
    expect(compareLocalHeader(local, central, 'a.txt')).toBeNull();
  });
  it('treats a missing or wrongly-signed header as a damaged archive', () => {
    expect(compareLocalHeader(null, central, null)?.code).toBe('not_a_zip');
    expect(compareLocalHeader({ ...local, signature: 0 }, central, null)?.code).toBe('not_a_zip');
  });
  it.each([
    ['method', { method: 0 }],
    ['encryption flag', { flags: 1 }],
    ['name length', { nameLength: 6 }],
    ['compressed size', { compressedSize: 11 }],
    ['uncompressed size', { uncompressedSize: 21 }],
  ])('rejects a %s mismatch as overlapping_entries', (_what, patch) => {
    expect(compareLocalHeader({ ...local, ...patch }, central, 'a.txt')?.code).toBe('overlapping_entries');
  });
  it('rejects a differing name', () => {
    expect(compareLocalHeader(local, central, 'b.txt')?.code).toBe('overlapping_entries');
  });
  it('ignores sizes when a data descriptor is used (bit 3) or zip64 markers are present', () => {
    expect(compareLocalHeader({ ...local, flags: 0x0008, compressedSize: 0, uncompressedSize: 0 }, { ...central, flags: 0x0008 }, 'a.txt')).toBeNull();
    expect(compareLocalHeader({ ...local, compressedSize: 0xffffffff, uncompressedSize: 0xffffffff }, central, 'a.txt')).toBeNull();
  });
  it('skips the name comparison when it cannot be decoded reliably', () => {
    expect(compareLocalHeader(local, central, null)).toBeNull();
  });
});

describe('parseLocalHeader', () => {
  it('reads the fixed fields little-endian', () => {
    const b = Buffer.alloc(30);
    b.writeUInt32LE(0x04034b50, 0);
    b.writeUInt16LE(0x0808, 6);
    b.writeUInt16LE(8, 8);
    b.writeUInt32LE(11, 18);
    b.writeUInt32LE(22, 22);
    b.writeUInt16LE(5, 26);
    b.writeUInt16LE(7, 28);
    expect(parseLocalHeader(b)).toEqual({
      signature: 0x04034b50,
      flags: 0x0808,
      method: 8,
      compressedSize: 11,
      uncompressedSize: 22,
      nameLength: 5,
      extraLength: 7,
    });
  });
  it('returns null for short input', () => {
    expect(parseLocalHeader(Buffer.alloc(10))).toBeNull();
  });
});

describe('contentHashInput and comparePaths', () => {
  it('sorts by code point and joins path NUL sha newline', () => {
    const files = [
      { path: 'b', sha256: '22' },
      { path: 'B', sha256: '11' },
      { path: 'a/z', sha256: '33' },
    ];
    // 'B' (0x42) < 'a' (0x61) < 'b' (0x62)
    expect(contentHashInput(files)).toBe('B\u000011\na/z\u000033\nb\u000022\n');
  });
  it('is independent of input order', () => {
    const a = [{ path: 'x', sha256: '1' }, { path: 'y', sha256: '2' }];
    expect(contentHashInput(a)).toBe(contentHashInput([...a].reverse()));
  });
  it('comparePaths is a strict total order', () => {
    expect(comparePaths('a', 'b')).toBe(-1);
    expect(comparePaths('b', 'a')).toBe(1);
    expect(comparePaths('a', 'a')).toBe(0);
  });
});

describe('classifyError', () => {
  const named = (msg: string, code?: string) => Object.assign(new Error(msg), code ? { code } : {});
  it('passes through IngestRejection', () => {
    const v = { code: 'symlink_entry' as const, detail: 'd' };
    expect(classifyError(new IngestRejection(v))).toBe(v);
  });
  it.each([
    [named('incorrect header check', 'Z_DATA_ERROR'), 'not_a_zip'],
    [named('end of central directory record signature not found'), 'not_a_zip'],
    [named('too many bytes in the stream. expected 5. got at least 6'), 'compression_ratio'],
    [named('absolute path: /x'), 'absolute_path'],
    [named('invalid relative path: ../x'), 'path_traversal'],
    [named('invalid characters in fileName: a\\b'), 'path_traversal'],
    [named('unsupported compression method: 12'), 'unsupported_compression'],
    [named('encrypted file'), 'encrypted_entry'],
    [named('EEXIST: file already exists', 'EEXIST'), 'name_collision'],
    [named('ENOTDIR', 'ENOTDIR'), 'name_collision'],
    [named('ENOSPC: no space left', 'ENOSPC'), 'internal_error'],
    [new TypeError('bug'), 'internal_error'],
    ['a string', 'internal_error'],
    [null, 'internal_error'],
  ])('maps %# to the right code', (err, code) => {
    expect(classifyError(err).code).toBe(code);
  });
});
