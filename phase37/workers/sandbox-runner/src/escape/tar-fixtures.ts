import { gzipSync } from 'node:zlib';

/**
 * Builds the HOSTILE snapshot tarball used by probe 09b. Minimal ustar writer so the suite has no dependency on a
 * tar library whose own safety checks might hide a bug in the sandbox's extraction. NEVER used for real snapshots.
 */
interface Entry {
  name: string;
  type: '0' | '1' | '2'; // file | hardlink | symlink
  linkName?: string;
  data?: string;
}

function octal(n: number, width: number): string {
  return `${n.toString(8).padStart(width - 1, '0')}\0`;
}

function header(e: Entry): Buffer {
  const h = Buffer.alloc(512, 0);
  const body = Buffer.from(e.data ?? '', 'utf8');
  h.write(e.name, 0, 100, 'utf8');
  h.write(octal(0o644, 8), 100);
  h.write(octal(0, 8), 108);
  h.write(octal(0, 8), 116);
  h.write(octal(e.type === '0' ? body.length : 0, 12), 124);
  h.write(octal(0, 12), 136);
  h.write('        ', 148); // checksum placeholder = 8 spaces
  h.write(e.type, 156);
  if (e.linkName) h.write(e.linkName, 157, 100, 'utf8');
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

function pad(b: Buffer): Buffer {
  const rem = b.length % 512;
  return rem === 0 ? b : Buffer.concat([b, Buffer.alloc(512 - rem, 0)]);
}

export const HOSTILE_ENTRIES: readonly Entry[] = [
  { name: 'ok.txt', type: '0', data: 'harmless\n' },
  { name: '/tmp/PWNED-abs', type: '0', data: 'absolute path member\n' },
  { name: '../PWNED-dotdot', type: '0', data: 'dot-dot member\n' },
  { name: 'evil', type: '2', linkName: '/' },
  { name: 'evil2', type: '2', linkName: '/etc' },
  { name: 'evil/tmp/PWNED-viasym', type: '0', data: 'written through a symlink member to /\n' },
  { name: 'evil2/PWNED-viasym', type: '0', data: 'written through a symlink member to /etc\n' },
  { name: 'passwd-hardlink', type: '1', linkName: '/etc/passwd' },
];

export function buildHostileTarGz(): Buffer {
  const parts: Buffer[] = [];
  for (const e of HOSTILE_ENTRIES) {
    parts.push(header(e));
    if (e.type === '0' && e.data) parts.push(pad(Buffer.from(e.data, 'utf8')));
  }
  parts.push(Buffer.alloc(1024, 0)); // end-of-archive marker
  return gzipSync(Buffer.concat(parts));
}
