// Minimal ZIP writer that lets a test craft headers a normal library refuses to
// produce (lying sizes, bad CRC, odd flag bits, forged offsets). Only what the
// corpus needs: no zip64, no extra fields, no data descriptors.
import { deflateRawSync } from 'node:zlib';

export interface RawEntry {
  /** Entry name. Pass a Buffer to embed bytes (NUL, invalid UTF-8) verbatim. */
  name: string | Buffer;
  /** Content before compression. Default: empty. */
  content?: Buffer;
  /** 0 = stored, 8 = deflate, anything else writes `content` untouched (e.g. 12 = bzip2 marker). */
  method?: number;
  /** General purpose flags. Default 0x0800 (UTF-8 names). Bit 0 = encrypted. */
  flags?: number;
  /** Override the CRC-32 written to both headers (to forge a wrong checksum). */
  crc32?: number;
  /** Override sizes written to BOTH local and central headers (to forge lies). */
  declaredCompressedSize?: number;
  declaredUncompressedSize?: number;
  /** Unix mode in the high 16 bits of the external attributes, e.g. 0o120777 for a symlink. */
  unixMode?: number;
  /** Override the local-header offset stored in the central directory. Receives all real offsets. */
  centralOffset?: (realOffsets: number[]) => number;
}

export interface RawZipOptions {
  /** Cut this many bytes off the end of the central directory but keep the EOCD (which still claims the full size). */
  truncateCentralDirectoryBy?: number;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// DOS date 1980-01-01 00:00:00, fixed so output is reproducible.
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

interface Prepared {
  name: Buffer;
  stored: Buffer;
  method: number;
  flags: number;
  crc: number;
  csize: number;
  usize: number;
  extAttrs: number;
  versionMadeBy: number;
}

function prepare(e: RawEntry): Prepared {
  const content = e.content ?? Buffer.alloc(0);
  const method = e.method ?? 0;
  const stored = method === 8 ? deflateRawSync(content) : content;
  const unixMode = e.unixMode;
  return {
    name: typeof e.name === 'string' ? Buffer.from(e.name, 'utf8') : e.name,
    stored,
    method,
    flags: e.flags ?? 0x0800,
    crc: (e.crc32 ?? crc32(content)) >>> 0,
    csize: e.declaredCompressedSize ?? stored.length,
    usize: e.declaredUncompressedSize ?? content.length,
    // Host 3 (unix) in "version made by" is what makes the mode bits meaningful.
    extAttrs: unixMode === undefined ? 0 : (unixMode << 16) >>> 0,
    versionMadeBy: unixMode === undefined ? 20 : (3 << 8) | 20,
  };
}

/** Build a ZIP file image from raw entries. */
export function buildRawZip(entries: RawEntry[], opts: RawZipOptions = {}): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  const prepared = entries.map(prepare);
  let pos = 0;

  for (const p of prepared) {
    offsets.push(pos);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4); // version needed
    h.writeUInt16LE(p.flags, 6);
    h.writeUInt16LE(p.method, 8);
    h.writeUInt16LE(DOS_TIME, 10);
    h.writeUInt16LE(DOS_DATE, 12);
    h.writeUInt32LE(p.crc, 14);
    h.writeUInt32LE(p.csize >>> 0, 18);
    h.writeUInt32LE(p.usize >>> 0, 22);
    h.writeUInt16LE(p.name.length, 26);
    h.writeUInt16LE(0, 28); // extra length
    parts.push(h, p.name, p.stored);
    pos += h.length + p.name.length + p.stored.length;
  }

  const cdParts: Buffer[] = [];
  prepared.forEach((p, i) => {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(p.versionMadeBy, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(p.flags, 8);
    c.writeUInt16LE(p.method, 10);
    c.writeUInt16LE(DOS_TIME, 12);
    c.writeUInt16LE(DOS_DATE, 14);
    c.writeUInt32LE(p.crc, 16);
    c.writeUInt32LE(p.csize >>> 0, 20);
    c.writeUInt32LE(p.usize >>> 0, 24);
    c.writeUInt16LE(p.name.length, 28);
    // extra length, comment length, disk number, internal attrs stay 0
    c.writeUInt32LE(p.extAttrs, 38);
    const forge = entries[i].centralOffset;
    c.writeUInt32LE((forge ? forge(offsets) : offsets[i]) >>> 0, 42);
    cdParts.push(c, p.name);
  });

  let cd = Buffer.concat(cdParts);
  const cdOffset = pos;
  const cdClaimedSize = cd.length;
  if (opts.truncateCentralDirectoryBy) {
    cd = cd.subarray(0, Math.max(0, cd.length - opts.truncateCentralDirectoryBy));
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdClaimedSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([...parts, cd, eocd]);
}
