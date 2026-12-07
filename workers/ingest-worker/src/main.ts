import { loadConfig } from './config.js';
import { startWorker } from './worker.js';

const cfg = loadConfig();
const { close } = startWorker(cfg);
console.log(JSON.stringify({ msg: 'ingest worker started', concurrency: cfg.INGEST_CONCURRENCY }));

// Graceful shutdown: BullMQ close waits for in-flight jobs to finish.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void close().finally(() => process.exit(0));
  });
}
