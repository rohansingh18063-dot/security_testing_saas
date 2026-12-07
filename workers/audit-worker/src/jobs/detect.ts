import { detectStack, dirFs } from '@audit/detector';
import type { DetectJobData } from '@audit/shared';
import type { ApiClient } from '../api-client.js';
import { log } from '../log.js';
import type { Workspace } from '../workspace.js';

export interface DetectDeps {
  api: ApiClient;
  /** Lazy workspace for the snapshot's object key. */
  createWorkspace: (objectKey: string) => Workspace;
}

/**
 * Snapshot -> stack detection -> API. The detector only reads files as data
 * (never executes or imports them). The result POST is idempotent on the API
 * side, so a BullMQ retry after a lost response is safe.
 */
export async function processDetect(data: DetectJobData, deps: DetectDeps): Promise<void> {
  const started = Date.now();
  const ws = deps.createWorkspace(data.objectKey);
  try {
    const dir = await ws.get();
    const detected = await detectStack(dirFs(dir));
    await deps.api.postDetectResult({
      snapshotId: data.snapshotId,
      detectorVersion: detected.detectorVersion,
      detected,
    });
    log('detect job finished', {
      snapshotId: data.snapshotId,
      filesScanned: detected.stats.filesScanned,
      ms: Date.now() - started,
    });
  } finally {
    await ws.cleanup().catch(() => log('workspace cleanup failed', { snapshotId: data.snapshotId }));
  }
}
