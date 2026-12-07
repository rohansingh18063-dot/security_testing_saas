// Archive builders. Well-formed archives use yazl; anything hostile goes through
// the raw writer. Nothing is committed: every zip is written to os.tmpdir() at test time.
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, lstatSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import { buildRawZip, type RawEntry, type RawZipOptions } from './rawzip';

export interface FileSpec {
  path: string;
  content: string | Buffer;
  /** Defaults to a fixed date so archives are reproducible. */
  mtime?: Date;
  compress?: boolean;
}

const created: string[] = [];

/** One isolated tree per case: <root>/in/upload.zip and <root>/work/out/tree (the outDir). */
export interface CaseDirs {
  root: string;
  zipPath: string;
  outDir: string;
}

export function makeCaseDirs(label: string): CaseDirs {
  const root = mkdtempSync(join(tmpdir(), `ingest-corpus-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 30)}-`));
  created.push(root);
  const zipPath = join(root, 'in', 'upload.zip');
  // outDir sits two levels below root so ../ and ../../ traversal lands inside the snapshot.
  const outDir = join(root, 'work', 'out', 'tree');
  mkdirSync(dirname(zipPath), { recursive: true });
  mkdirSync(outDir, { recursive: true });
  return { root, zipPath, outDir };
}

export function cleanupAll(): void {
  for (const r of created.splice(0)) rmSync(r, { recursive: true, force: true });
}

/** Well-formed zip via yazl. */
export async function writeYazlZip(dest: string, files: FileSpec[]): Promise<void> {
  const zip = new yazl.ZipFile();
  for (const f of files) {
    const buf = typeof f.content === 'string' ? Buffer.from(f.content) : f.content;
    zip.addBuffer(buf, f.path, { mtime: f.mtime ?? new Date(Date.UTC(2024, 0, 1)), compress: f.compress ?? true });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(dest));
}

/** Hostile zip via the raw writer. */
export function writeRawZip(dest: string, entries: RawEntry[], opts?: RawZipOptions): void {
  writeFileSync(dest, buildRawZip(entries, opts));
}

export function writeBytes(dest: string, bytes: Buffer): void {
  writeFileSync(dest, bytes);
}

/** Deterministic pseudo-random bytes (xorshift32), so failures reproduce. */
export function pseudoRandomBytes(length: number, seed = 0x9e3779b9): Buffer {
  const out = Buffer.alloc(length);
  let s = seed >>> 0;
  for (let i = 0; i < length; i++) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out[i] = s & 0xff;
  }
  return out;
}

/** A normal small project; used for the accepted-path tests. */
export function normalProject(): FileSpec[] {
  return [
    { path: 'package.json', content: '{"name":"demo","version":"1.0.0"}\n' },
    { path: 'README.md', content: '# Demo\n\nA small project.\n' },
    { path: 'src/index.ts', content: 'export const hello = (n: string) => `hi ${n}`;\n' },
    { path: 'src/util/math.ts', content: 'export const add = (a: number, b: number) => a + b;\n' },
    { path: 'src/util/ünïcode-name.ts', content: '// non-ASCII file name is legal\n' },
    { path: 'public/logo.bin', content: pseudoRandomBytes(2048, 7), compress: false },
  ];
}

export interface TreeEntry {
  path: string;
  type: 'file' | 'dir' | 'symlink' | 'other';
  size: number;
}

/**
 * Recursive listing of everything under `root` (never follows symlinks).
 * `skip` prunes one absolute directory (its contents, not the directory itself).
 */
export function snapshotTree(root: string, skip?: string): TreeEntry[] {
  const out: TreeEntry[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = lstatSync(abs);
      const rel = relative(root, abs).split('\\').join('/');
      const type = st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other';
      out.push({ path: rel, type, size: type === 'file' ? st.size : 0 });
      if (type === 'dir' && abs !== skip) walk(abs);
    }
  };
  walk(root);
  return out;
}
