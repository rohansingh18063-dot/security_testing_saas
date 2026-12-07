import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import * as tar from 'tar';

/**
 * Tar filter: keep only regular files and directories. Symlinks, hardlinks,
 * devices and FIFOs are dropped even if the validator somehow let one through.
 * node-tar passes an lstat-based Stats object when packing.
 */
export function packFilter(_path: string, stat: { isFile(): boolean; isDirectory(): boolean }): boolean {
  return stat.isFile() || stat.isDirectory();
}

/** Packs the contents of treeDir into a gzip tarball at destPath. Never extracts or executes anything. */
export async function packTree(treeDir: string, destPath: string): Promise<void> {
  const stream = tar.create(
    {
      cwd: treeDir,
      gzip: true,
      portable: true, // strips uid/gid and other host-specific metadata
      filter: packFilter as unknown as NonNullable<Parameters<typeof tar.create>[0]['filter']>,
    },
    ['.'],
  );
  await pipeline(stream, createWriteStream(destPath, { mode: 0o600 }));
}
