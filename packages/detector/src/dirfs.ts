import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { IGNORED_DIRS, MAX_FILES, MAX_READ_BYTES, type DetectorFs } from './types.js';

export interface DirFsOptions {
  /** Override the 50000-file cap (tests). */
  maxFiles?: number;
  /** Override the 1 MiB per-file read cap (tests). */
  maxReadBytes?: number;
}

/**
 * DetectorFs over a real directory. Never follows symlinks (they are skipped, not
 * resolved), skips dependency/build dirs, caps the file count and per-file read size,
 * and refuses any path that would leave the root.
 */
export function dirFs(rootDir: string, options: DirFsOptions = {}): DetectorFs {
  const root = path.resolve(rootDir);
  const maxFiles = options.maxFiles ?? MAX_FILES;
  const readCap = options.maxReadBytes ?? MAX_READ_BYTES;
  let skipped = 0;
  let cached: Promise<{ path: string; size: number }[]> | null = null;

  async function walk(): Promise<{ path: string; size: number }[]> {
    const out: { path: string; size: number }[] = [];
    skipped = 0;
    // Depth-first with an explicit stack; names sorted so the cap cuts deterministically.
    const stack: string[] = [''];
    while (stack.length > 0) {
      const rel = stack.pop() as string;
      let names: string[];
      try {
        names = await readdir(path.join(root, rel));
      } catch {
        skipped++;
        continue;
      }
      names.sort();
      const subdirs: string[] = [];
      for (const name of names) {
        const childRel = rel ? `${rel}/${name}` : name;
        let st;
        try {
          st = await lstat(path.join(root, childRel));
        } catch {
          skipped++;
          continue;
        }
        if (st.isSymbolicLink()) {
          skipped++;
          continue;
        }
        if (st.isDirectory()) {
          if (IGNORED_DIRS.has(name)) skipped++;
          else subdirs.push(childRel);
          continue;
        }
        if (!st.isFile()) {
          skipped++;
          continue;
        }
        if (out.length >= maxFiles) {
          skipped++;
          continue;
        }
        out.push({ path: childRel, size: st.size });
      }
      if (out.length >= maxFiles) {
        // Cap reached: remaining directories are not visited, count them as skipped.
        skipped += subdirs.length + stack.length;
        break;
      }
      for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i] as string);
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /** Resolve a relative path inside the root, or null if it escapes or is invalid. */
  function safeRelative(p: string): string | null {
    if (typeof p !== 'string' || p.length === 0 || p.includes('\0')) return null;
    const norm = p.replace(/\\/g, '/');
    if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return null;
    const parts = norm.split('/').filter((s) => s !== '' && s !== '.');
    if (parts.length === 0 || parts.includes('..')) return null;
    const abs = path.resolve(root, ...parts);
    const back = path.relative(root, abs);
    if (back === '' || back.startsWith('..') || path.isAbsolute(back)) return null;
    return parts.join('/');
  }

  return {
    listFiles() {
      cached ??= walk();
      return cached;
    },
    skippedCount() {
      return skipped;
    },
    async readText(p: string, maxBytes: number): Promise<string | null> {
      const rel = safeRelative(p);
      if (rel === null) return null;
      try {
        // lstat every component so a symlinked parent directory is refused too.
        const parts = rel.split('/');
        let cur = root;
        for (let i = 0; i < parts.length; i++) {
          cur = path.join(cur, parts[i] as string);
          const st = await lstat(cur);
          if (st.isSymbolicLink()) return null;
          if (i === parts.length - 1 && !st.isFile()) return null;
        }
        const limit = Math.max(0, Math.min(maxBytes, readCap));
        const fh = await open(cur, 'r');
        try {
          const buf = Buffer.alloc(limit);
          const { bytesRead } = await fh.read(buf, 0, limit, 0);
          const slice = buf.subarray(0, bytesRead);
          if (slice.includes(0)) return null; // binary file
          return slice.toString('utf8');
        } finally {
          await fh.close();
        }
      } catch {
        return null;
      }
    },
  };
}
