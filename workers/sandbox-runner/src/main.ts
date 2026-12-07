import { loadConfig } from './config.js';
import { startWorker } from './worker.js';

// Entry point. loadConfig() throws (and the process exits non-zero) unless Mode B is deliberately enabled.
// NOT APPROVED to run customer code until gate G4 passes (docs/sandbox-gate-G4.md).
try {
  const cfg = loadConfig();
  startWorker(cfg);
  console.log(`sandbox-runner started (runtime=${cfg.SANDBOX_RUNTIME}). Gate G4 reference: ${cfg.SANDBOX_G4_REPORT_REF}`);
} catch (err) {
  // Message only: config errors never include secret values (zod issues name fields, not values).
  console.error(`sandbox-runner not started: ${err instanceof Error ? err.message.split('\n')[0] : 'unknown error'}`);
  process.exit(1);
}
