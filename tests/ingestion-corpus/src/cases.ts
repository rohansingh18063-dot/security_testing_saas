// The hostile corpus. Each case builds one archive and names the rejection code the
// validator must return. `expect` as an array means "any of these" and is used only where
// the spec does not fix which of several limits trips first; those do not count toward
// the coverage check (coverage.test.ts), which needs a single-code case per code.
import type { IngestLimits, RejectionCode } from '../../../packages/shared/src/ingest';
import { pseudoRandomBytes, writeBytes, writeRawZip, writeYazlZip } from './builders';
import { buildRawZip, type RawEntry } from './rawzip';

export interface HostileCase {
  name: string;
  expect: RejectionCode | RejectionCode[];
  limits?: Partial<IngestLimits>;
  build: (zipPath: string) => Promise<void> | void;
}

const MiB = 1024 * 1024;
const ok = (): RawEntry => ({ name: 'ok.txt', content: Buffer.from('fine\n') });
const raw = (entries: RawEntry[]) => (zipPath: string) => writeRawZip(zipPath, entries);
const zeros = (n: number) => Buffer.alloc(n);
// A ratio override big enough that only the limit under test can fire.
const NO_RATIO = 1e9;

const UNIX_SYMLINK = 0o120777;
const UNIX_CHAR_DEVICE = 0o020666;
const UNIX_BLOCK_DEVICE = 0o060660;
const UNIX_FIFO = 0o010644;

export const HOSTILE_CASES: HostileCase[] = [
  // ---- not a zip ----
  {
    name: 'random bytes',
    expect: 'not_a_zip',
    build: (p) => writeBytes(p, Buffer.concat([Buffer.from([0x00]), pseudoRandomBytes(4096)])),
  },
  {
    name: 'plain text file',
    expect: 'not_a_zip',
    build: (p) => writeBytes(p, Buffer.from('This is a text file, not an archive.\n'.repeat(20))),
  },
  { name: 'zero-byte file', expect: 'not_a_zip', build: (p) => writeBytes(p, Buffer.alloc(0)) },
  {
    name: 'truncated zip (cut inside the central directory area)',
    expect: 'not_a_zip',
    build: (p) => {
      const full = buildRawZip([ok(), { name: 'b.txt', content: Buffer.from('b'.repeat(500)) }]);
      writeBytes(p, full.subarray(0, full.length - 40));
    },
  },
  {
    name: 'central directory shorter than the end record claims',
    expect: 'not_a_zip',
    build: (p) =>
      writeRawZip(p, [ok(), { name: 'second.txt', content: Buffer.from('2') }], { truncateCentralDirectoryBy: 30 }),
  },

  // ---- empty ----
  { name: 'archive with no entries', expect: 'empty_archive', build: raw([]) },

  // ---- encryption / compression method ----
  {
    name: 'entry with the encrypted flag',
    expect: 'encrypted_entry',
    build: raw([ok(), { name: 'secret.txt', content: pseudoRandomBytes(64), flags: 0x0801 }]),
  },
  {
    name: 'bzip2 (method 12) entry',
    expect: 'unsupported_compression',
    build: raw([{ name: 'a.txt', content: pseudoRandomBytes(64, 3), method: 12 }]),
  },

  // ---- path traversal ----
  { name: 'traversal ../evil', expect: 'path_traversal', build: raw([ok(), { name: '../evil', content: Buffer.from('x') }]) },
  {
    name: 'traversal a/../../evil',
    expect: 'path_traversal',
    build: raw([ok(), { name: 'a/../../evil', content: Buffer.from('x') }]),
  },
  {
    name: 'traversal with backslashes',
    expect: 'path_traversal',
    build: raw([ok(), { name: '..\\..\\evil.txt', content: Buffer.from('x') }]),
  },
  {
    name: 'traversal with mixed separators',
    expect: 'path_traversal',
    build: raw([ok(), { name: 'a/..\\..\\evil.txt', content: Buffer.from('x') }]),
  },

  // ---- absolute paths ----
  { name: 'absolute /etc/passwd', expect: 'absolute_path', build: raw([{ name: '/etc/passwd', content: Buffer.from('x') }]) },
  { name: 'absolute C:/x', expect: 'absolute_path', build: raw([ok(), { name: 'C:/x', content: Buffer.from('x') }]) },
  {
    name: 'absolute C:\\Windows\\x',
    expect: 'absolute_path',
    build: raw([ok(), { name: 'C:\\Windows\\x', content: Buffer.from('x') }]),
  },

  // ---- Windows-hostile names ----
  {
    name: 'windows name CON',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'CON', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name nul.txt',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'nul.txt', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name src/Aux.js',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'src/Aux.js', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name COM1',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'COM1', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name lpt9.log',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'lpt9.log', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name trailing-dot.txt.',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'trailing-dot.txt.', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name trailing-space.txt ',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'trailing-space.txt ', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name dir./file.txt',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'dir./file.txt', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name a.txt:hidden',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'a.txt:hidden', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name we?ird.txt',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'we?ird.txt', content: Buffer.from('x') }]),
  },
  {
    name: 'windows name pipe|name',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'pipe|name', content: Buffer.from('x') }]),
  },

  // ---- invalid file names ----
  {
    name: 'NUL byte in name',
    expect: 'invalid_filename',
    build: raw([ok(), { name: Buffer.from('safe.txt\0.exe'), content: Buffer.from('x') }]),
  },
  {
    name: 'control characters in name',
    expect: 'invalid_filename',
    build: raw([ok(), { name: Buffer.from('bad\x01\x1fname.txt'), content: Buffer.from('x') }]),
  },
  {
    name: 'newline in name',
    expect: 'invalid_filename',
    build: raw([ok(), { name: 'line\nbreak.txt', content: Buffer.from('x') }]),
  },

  // ---- link and special entries (unix mode in external attributes) ----
  {
    name: 'symlink entry',
    expect: 'symlink_entry',
    build: raw([ok(), { name: 'link', content: Buffer.from('/etc/passwd'), unixMode: UNIX_SYMLINK }]),
  },
  {
    name: 'symlink whose target escapes with ..',
    expect: 'symlink_entry',
    build: raw([ok(), { name: 'docs/link', content: Buffer.from('../../../..'), unixMode: UNIX_SYMLINK }]),
  },
  {
    name: 'character device entry',
    expect: 'special_file',
    build: raw([ok(), { name: 'dev/null', content: Buffer.alloc(0), unixMode: UNIX_CHAR_DEVICE }]),
  },
  {
    name: 'block device entry',
    expect: 'special_file',
    build: raw([ok(), { name: 'dev/sda', content: Buffer.alloc(0), unixMode: UNIX_BLOCK_DEVICE }]),
  },
  {
    name: 'fifo entry',
    expect: 'special_file',
    build: raw([ok(), { name: 'pipe', content: Buffer.alloc(0), unixMode: UNIX_FIFO }]),
  },

  // ---- path shape limits ----
  {
    name: 'path longer than 255 characters (short segments)',
    expect: 'path_too_long',
    // 6 segments of 49 chars + separators + file = well over 255 total, each segment legal.
    build: raw([ok(), { name: `${Array.from({ length: 6 }, (_, i) => String(i).repeat(49)).join('/')}/f.txt`, content: Buffer.from('x') }]),
  },
  {
    name: 'single file name longer than 255 characters',
    expect: 'path_too_long',
    build: raw([ok(), { name: `${'n'.repeat(256)}.txt`, content: Buffer.from('x') }]),
  },
  {
    name: 'path deeper than 40 levels',
    expect: 'path_too_deep',
    build: raw([ok(), { name: `${'d/'.repeat(41)}f.txt`, content: Buffer.from('x') }]),
  },

  // ---- collisions ----
  {
    name: 'case-only collision',
    expect: 'name_collision',
    build: raw([
      { name: 'README.md', content: Buffer.from('a') },
      { name: 'readme.md', content: Buffer.from('b') },
    ]),
  },
  {
    name: 'unicode normalization collision (NFC vs NFD)',
    expect: 'name_collision',
    build: raw([
      { name: 'caf\u00e9.txt', content: Buffer.from('a') }, // precomposed
      { name: 'cafe\u0301.txt', content: Buffer.from('b') }, // e + combining acute
    ]),
  },

  // ---- count / size limits (limits lowered to keep the cases fast) ----
  {
    name: 'more files than maxFiles',
    expect: 'too_many_files',
    limits: { maxFiles: 5 },
    build: (p) => writeYazlZip(p, Array.from({ length: 6 }, (_, i) => ({ path: `f${i}.txt`, content: `file ${i}` }))),
  },
  {
    name: 'zip larger than maxZipBytes',
    expect: 'zip_too_large',
    limits: { maxZipBytes: 1024 },
    // Incompressible and stored, so the archive really is bigger than the limit.
    build: (p) => writeYazlZip(p, [{ path: 'blob.bin', content: pseudoRandomBytes(8 * 1024), compress: false }]),
  },
  {
    name: 'total uncompressed size over maxUncompressedBytes',
    expect: 'uncompressed_too_large',
    limits: { maxUncompressedBytes: 1 * MiB, maxFileBytes: 10 * MiB, maxRatio: NO_RATIO },
    build: raw([
      { name: 'a.bin', content: zeros(600 * 1024), method: 8 },
      { name: 'b.bin', content: zeros(600 * 1024), method: 8 },
    ]),
  },
  {
    name: 'single file over maxFileBytes',
    expect: 'file_too_large',
    limits: { maxFileBytes: 1 * MiB, maxRatio: NO_RATIO },
    build: raw([ok(), { name: 'big.bin', content: zeros(2 * MiB), method: 8 }]),
  },
  {
    name: 'zip bomb: one highly compressible file over the default ratio',
    expect: 'compression_ratio',
    // Default limits: 5 MiB of zeros deflates to ~5 KiB, ratio ~1000 against a limit of 100.
    build: raw([{ name: 'bomb.bin', content: zeros(5 * MiB), method: 8 }]),
  },

  // ---- lies in the headers: enforcement must use the real stream, not the declared size ----
  {
    name: 'declared size 10 bytes, real stream 3 MiB (limits lowered to 1 MiB)',
    expect: ['file_too_large', 'uncompressed_too_large', 'compression_ratio'],
    limits: { maxFileBytes: 1 * MiB, maxUncompressedBytes: 1 * MiB, maxRatio: NO_RATIO },
    build: raw([{ name: 'liar.bin', content: zeros(3 * MiB), method: 8, declaredUncompressedSize: 10 }]),
  },
  {
    name: 'declared size 10 bytes, real stream a bomb (default limits)',
    expect: ['file_too_large', 'uncompressed_too_large', 'compression_ratio'],
    // 600 MiB would be slow to build; rely on the default ratio of 100 instead.
    build: raw([{ name: 'liar.bin', content: zeros(8 * MiB), method: 8, declaredUncompressedSize: 10 }]),
  },
  {
    name: 'wrong CRC-32',
    expect: ['internal_error', 'not_a_zip'],
    build: raw([ok(), { name: 'tampered.txt', content: Buffer.from('payload'), crc32: 0xdeadbeef }]),
  },

  // ---- overlapping entries ----
  {
    name: 'two central entries share one local header offset',
    expect: 'overlapping_entries',
    build: raw([
      { name: 'a.txt', content: Buffer.from('hello') },
      { name: 'b.txt', content: Buffer.from('world'), centralOffset: (offs) => offs[0] },
    ]),
  },
  {
    name: 'first entry declared size swallows the second entry',
    expect: 'overlapping_entries',
    build: raw([
      // Real data is 5 bytes; the declared (stored) size also covers b.txt's local header and data.
      { name: 'a.txt', content: Buffer.from('hello'), declaredCompressedSize: 5 + 30 + 5 + 5, declaredUncompressedSize: 5 + 30 + 5 + 5 },
      { name: 'b.txt', content: Buffer.from('world') },
    ]),
  },
];
