// validateArchive: the single entry point. Treats the archive as hostile and never throws for it.
import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { INGEST_LIMITS, type IngestLimits, type IngestManifest } from '@audit/shared';
import { checkZipFileSize, classifyError, comparePaths, contentHashInput, type Violation } from './checks.js';
import { extractPlan } from './extract.js';
import { readPlan } from './plan.js';

function rejectedManifest(v: Violation): IngestManifest {
  return {
    status: 'rejected',
    rejection: { code: v.code, detail: v.detail, ...(v.entry ? { entry: v.entry } : {}) },
    stats: { fileCount: 0, totalBytes: 0, excludedCount: 0, excludedReasons: {} },
    files: [],
  };
}

/** Removes everything inside outDir (not outDir itself). Used so a rejection leaves nothing behind. */
export async function cleanDir(outDir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(outDir);
  } catch {
    return; // nothing was created
  }
  await Promise.all(names.map((n) => rm(path.join(outDir, n), { recursive: true, force: true })));
}

/**
 * Validates `zipPath` and, if acceptable, extracts it under `outDir`.
 * Phase 1 vets metadata only (plan.ts); phase 2 streams bytes with live limit enforcement (extract.ts).
 * Returns a rejected manifest (and an empty outDir) on any problem. `onInternalError` is for logging
 * unexpected failures; it receives the raw error and must not forward it to users.
 */
export async function validateArchive(
  zipPath: string,
  outDir: string,
  limitsOverride: Partial<IngestLimits> = {},
  onInternalError?: (err: unknown) => void,
): Promise<IngestManifest> {
  const limits: IngestLimits = { ...INGEST_LIMITS, ...limitsOverride };
  try {
    const st = await stat(zipPath);
    if (!st.isFile()) return rejectedManifest({ code: 'not_a_zip', detail: 'The upload is not a file.' });
    const tooBig = checkZipFileSize(st.size, limits);
    if (tooBig) return rejectedManifest(tooBig);
    if (st.size < 22) return rejectedManifest({ code: 'not_a_zip', detail: 'The file is too small to be a ZIP archive.' });

    await mkdir(outDir, { recursive: true, mode: 0o755 });

    const plan = await readPlan(zipPath, st.size, limits);

    const excludedReasons: Record<string, number> = {};
    let excludedCount = 0;
    for (const e of plan) {
      if (e.excluded && !e.isDirectory) {
        excludedCount += 1;
        excludedReasons[e.excluded] = (excludedReasons[e.excluded] ?? 0) + 1;
      }
    }

    const files = await extractPlan(zipPath, outDir, plan, limits);
    if (files.length === 0) {
      await cleanDir(outDir);
      return rejectedManifest({
        code: 'empty_archive',
        detail: excludedCount > 0 ? 'The archive only contains files we skip (such as .git or node_modules).' : 'The archive has no files in it.',
      });
    }

    files.sort((a, b) => comparePaths(a.path, b.path));
    const contentHash = createHash('sha256').update(contentHashInput(files)).digest('hex');
    return {
      status: 'accepted',
      stats: {
        fileCount: files.length,
        totalBytes: files.reduce((n, f) => n + f.size, 0),
        excludedCount,
        excludedReasons,
      },
      contentHash,
      files,
    };
  } catch (err) {
    await cleanDir(outDir).catch(() => undefined);
    const v = classifyError(err);
    if (v.code === 'internal_error') onInternalError?.(err);
    return rejectedManifest(v);
  }
}
