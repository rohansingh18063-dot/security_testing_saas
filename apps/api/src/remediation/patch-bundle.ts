// Patch-file delivery for ZIP-sourced projects (docs/08 section 7 step 7): there is no PR target, so the user gets a
// ZIP with the unified diff(s) and plain instructions, and applies them manually. Pure function, no dependencies:
// the archive uses the "stored" method (no compression), which every unzip tool reads.
import { createHash } from 'node:crypto';

export interface BundlePatch {
  id: string;
  title: string;
  origin: 'template' | 'ai';
  state: string;
  diff: string;
  diffSha256: string;
  files: string[];
  rationale: string;
  /** Latest verification outcome, if any. Shown as written: 'fix_applied' is not 'verified'. */
  verificationOutcome: string | null;
  approvedBy: string | null;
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
  for (let i = 0; i < buf.length; i++) c = (CRC_TABLE[(c ^ (buf[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface Entry {
  name: string;
  data: Buffer;
}

/** Builds a stored-method ZIP. Names must be safe relative paths (the caller controls them: ids and fixed names). */
export function buildZip(entries: Entry[], now: Date = new Date()): Buffer {
  const dosTime = ((now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1)) & 0xffff;
  const dosDate = (((Math.max(1980, now.getUTCFullYear()) - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate()) & 0xffff;
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    if (e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\\')) throw new Error('unsafe zip entry name');
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, e.data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(e.data.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += local.length + name.length + e.data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

/**
 * The bundle for one or more patches of a project. Only text. Contains NO secret (the diff passed validation) and no
 * file content beyond the diff itself.
 */
export function buildPatchBundle(patches: BundlePatch[], generatedAt: Date = new Date()): { zip: Buffer; fileName: string } {
  const entries: Entry[] = [];
  const manifest = patches.map((p) => ({
    id: p.id,
    origin: p.origin,
    aiGenerated: p.origin === 'ai',
    state: p.state,
    verification: p.verificationOutcome ?? 'not_verified',
    diffSha256: p.diffSha256,
    files: p.files,
    approvedBy: p.approvedBy,
  }));
  entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify({ generatedAt: generatedAt.toISOString(), patches: manifest }, null, 2), 'utf8') });
  for (const p of patches) {
    entries.push({ name: `patches/${p.id}.patch`, data: Buffer.from(p.diff, 'utf8') });
  }
  entries.push({ name: 'README.txt', data: Buffer.from(readme(patches), 'utf8') });
  const zip = buildZip(entries, generatedAt);
  // Stable, content-derived name part so two different bundles never share a file name.
  const tag = createHash('sha256').update(patches.map((p) => p.diffSha256).join(',')).digest('hex').slice(0, 8);
  return { zip, fileName: `audit-fixes-${tag}.zip` };
}

function readme(patches: BundlePatch[]): string {
  const lines = [
    'Audit fix patches',
    '=================',
    '',
    'What is this? Suggested code changes for findings in your audit. Nothing has been changed in your project.',
    'Review each .patch file like any code change before you use it.',
    '',
    'How to apply one (from the root folder of your project, with Git installed):',
    '  git apply --check patches/<id>.patch     (dry run; changes nothing)',
    '  git apply patches/<id>.patch',
    'Without Git: patch -p1 < patches/<id>.patch',
    '',
    'After applying, run your tests and run a new audit. A fix counts as verified only when the platform re-scan shows',
    'the finding is gone, nothing new appeared, and your tests ran and passed.',
    '',
  ];
  for (const p of patches) {
    lines.push(`- ${p.id}: ${p.title.slice(0, 200)}`);
    lines.push(`    files: ${p.files.join(', ')}`);
    lines.push(`    source: ${p.origin === 'ai' ? 'AI-generated suggestion (human review required)' : 'ready-made template'}`);
    lines.push(`    status: ${p.state}${p.verificationOutcome ? `, verification: ${p.verificationOutcome}` : ', not verified'}`);
    lines.push(`    note: ${p.rationale.replace(/\s+/g, ' ').slice(0, 600)}`);
  }
  return lines.join('\n') + '\n';
}
