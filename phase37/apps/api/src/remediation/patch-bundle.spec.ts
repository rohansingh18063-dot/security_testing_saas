import { inflateRawSync } from 'node:zlib';
import { buildPatchBundle, buildZip, crc32 } from './patch-bundle';

/** Minimal reader for the stored-method archives buildZip produces; proves the bytes are a valid zip layout. */
function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const eocd = buf.length - 22;
  expect(buf.readUInt32LE(eocd)).toBe(0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataStart, dataStart + size);
    const data = method === 0 ? raw : inflateRawSync(raw);
    expect(crc32(data)).toBe(crc);
    out.set(name, Buffer.from(data));
    p += 46 + nameLen;
  }
  return out;
}

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});

describe('buildZip', () => {
  it('round-trips entries with correct CRCs and UTF-8 names', () => {
    const z = readZip(buildZip([{ name: 'a.txt', data: Buffer.from('hello') }, { name: 'dir/b.txt', data: Buffer.from('wörld') }]));
    expect(z.get('a.txt')?.toString()).toBe('hello');
    expect(z.get('dir/b.txt')?.toString()).toBe('wörld');
  });
  it('refuses unsafe entry names', () => {
    for (const name of ['../x', '/abs', 'a\\b']) expect(() => buildZip([{ name, data: Buffer.alloc(0) }])).toThrow();
  });
});

describe('buildPatchBundle', () => {
  const p = { id: '33333333-3333-4333-8333-333333333333', title: 'XSS in page', origin: 'ai' as const, state: 'approved', diff: '--- a/x\n+++ b/x\n@@ -1,1 +1,1 @@\n-a\n+b\n', diffSha256: 'a'.repeat(64), files: ['x'], rationale: 'AI-generated suggestion', verificationOutcome: null, approvedBy: 'u1' };
  it('contains the diff, a manifest that labels AI patches, and a plain-language README', () => {
    const { zip, fileName } = buildPatchBundle([p]);
    expect(fileName).toMatch(/^audit-fixes-[0-9a-f]{8}\.zip$/);
    const z = readZip(zip);
    expect([...z.keys()].sort()).toEqual(['README.txt', 'manifest.json', `patches/${p.id}.patch`]);
    expect(z.get(`patches/${p.id}.patch`)?.toString()).toBe(p.diff);
    const manifest = JSON.parse(z.get('manifest.json')!.toString());
    expect(manifest.patches[0]).toMatchObject({ aiGenerated: true, verification: 'not_verified', approvedBy: 'u1' });
    const readme = z.get('README.txt')!.toString();
    expect(readme).toMatch(/AI-generated suggestion/);
    expect(readme).toMatch(/not verified/);
    expect(readme).toMatch(/git apply --check/);
  });
  it('does not call fix_applied verified', () => {
    const z = readZip(buildPatchBundle([{ ...p, state: 'applied', verificationOutcome: 'fix_applied' }]).zip);
    expect(z.get('README.txt')!.toString()).toMatch(/verification: fix_applied/);
    expect(JSON.parse(z.get('manifest.json')!.toString()).patches[0].verification).toBe('fix_applied');
  });
});
