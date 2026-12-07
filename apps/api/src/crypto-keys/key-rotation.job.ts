import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { KeyRotationService } from './key-rotation.service';

/**
 * Scheduler for KeyRotationService.runOnce(). Off unless CRYPTO_ROTATION_JOB_ENABLED is exactly 'true' (default off, so
 * importing the module changes nothing until an operator opts in). Interval: CRYPTO_ROTATION_INTERVAL_MINUTES (default 360,
 * allowed 5..10080).
 *
 * Runs inside the API process on purpose: the work is a handful of tiny rows per run, and every step is compare-and-set in
 * the store, so several replicas running it at once are safe (the loser's update matches 0 rows). If operators prefer a
 * dedicated runner, leave the flag off and call runOnce() from a CronJob/CLI instead (docs/key-management.md section 5).
 */
@Injectable()
export class KeyRotationJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KeyRotationJob.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly rotation: KeyRotationService) {}

  onModuleInit(): void {
    if (process.env.CRYPTO_ROTATION_JOB_ENABLED !== 'true') return;
    const raw = Number(process.env.CRYPTO_ROTATION_INTERVAL_MINUTES ?? '360');
    const minutes = Number.isInteger(raw) && raw >= 5 && raw <= 10_080 ? raw : 360; // bad value -> safe default, not a crash
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref(); // never keep the process alive just for this
    this.logger.log(`key rotation job enabled, every ${minutes} min`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Exported for tests and for an operator-triggered run. Skips if the previous run is still going. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const s = await this.rotation.runOnce();
      this.logger.log(`rotation run: rewrapped=${s.rewrappedKeys} rotated=${s.rotatedOrgs} failed=${s.failedOrgs}`);
    } catch (e) {
      this.logger.error(`rotation run failed: ${e instanceof Error ? e.name : 'error'}`); // no message: could echo SQL
    } finally {
      this.running = false;
    }
  }
}
