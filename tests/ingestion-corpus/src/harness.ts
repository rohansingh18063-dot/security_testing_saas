import type { IngestLimits, IngestManifest } from '../../../packages/shared/src/ingest';
import { validateArchive } from '../../../workers/ingest-sandbox/src/validate';
import { makeCaseDirs, snapshotTree, type CaseDirs, type TreeEntry } from './builders';

export interface RunResult extends CaseDirs {
  manifest: IngestManifest;
  /** Listing of the temp root excluding the contents of outDir, before and after validation. */
  outsideBefore: TreeEntry[];
  outsideAfter: TreeEntry[];
  /** Listing of outDir after validation. */
  outDirAfter: TreeEntry[];
}

/** Build an archive into a fresh temp tree, validate it, and snapshot around the call. */
export async function runCase(
  label: string,
  build: (zipPath: string) => Promise<void> | void,
  limits?: Partial<IngestLimits>,
): Promise<RunResult> {
  const dirs = makeCaseDirs(label);
  await build(dirs.zipPath);
  const outsideBefore = snapshotTree(dirs.root, dirs.outDir);
  const manifest = await validateArchive(dirs.zipPath, dirs.outDir, limits);
  const outsideAfter = snapshotTree(dirs.root, dirs.outDir);
  const outDirAfter = snapshotTree(dirs.outDir);
  return { ...dirs, manifest, outsideBefore, outsideAfter, outDirAfter };
}
