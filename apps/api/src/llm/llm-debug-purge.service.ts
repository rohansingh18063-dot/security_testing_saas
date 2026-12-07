import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DbService } from '../db/db.service';

const HOUR_MS = 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 90_000;

/**
 * Hourly purge of expired redacted LLM debug rows (migration 0021 note: "schedule llm_debug_purge() at least hourly").
 * llm_debug_purge() is SECURITY DEFINER and deletes only rows past their own hard expiry (max 7 days), so running it is
 * safe whatever the AI flag says. It also runs while FEATURE_AI_ENABLED is off, so rows written while AI was on still
 * expire after a switch-off. Not scheduled when NODE_ENV=test. Never throws; logs a count only.
 */
@Injectable()
export class LlmDebugPurgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LlmDebugPurgeService.name);
  private first?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: DbService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.first = setTimeout(() => void this.purge(), FIRST_RUN_DELAY_MS);
    this.first.unref();
    this.timer = setInterval(() => void this.purge(), HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  /** One run. Returns the number of rows removed (0 on failure). */
  async purge(): Promise<number> {
    try {
      const n = await this.db.withoutTenant(async (c) => {
        const r = await c.query<{ n: number | string | null }>('SELECT llm_debug_purge() AS n');
        return Number(r.rows[0]?.n ?? 0);
      });
      if (n > 0) this.logger.log(`llm debug purge removed=${n}`);
      return n;
    } catch (err) {
      this.logger.warn(`llm debug purge failed: ${(err as Error).name}`);
      return 0;
    }
  }
}
