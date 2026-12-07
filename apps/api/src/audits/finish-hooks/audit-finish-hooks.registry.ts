import { Injectable, Logger } from '@nestjs/common';
import type { AuditFinishContext, AuditFinishHook } from './audit-finish-hook';

/**
 * Collects AuditFinishHook implementations. Each hook class injects this registry and calls
 * register(this) in onModuleInit. The audit-internal finish logic calls runAll() once the final
 * status is known, inside the finish transaction.
 */
@Injectable()
export class AuditFinishHooksRegistry {
  private readonly logger = new Logger(AuditFinishHooksRegistry.name);
  private readonly hooks = new Map<string, AuditFinishHook>();

  register(hook: AuditFinishHook): void {
    // Re-registering the same name replaces it (hot reload / tests).
    this.hooks.set(hook.name, hook);
  }

  list(): AuditFinishHook[] {
    return [...this.hooks.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  /** Runs every hook in order, each inside its own SAVEPOINT so one failure cannot poison the transaction. */
  async runAll(ctx: AuditFinishContext): Promise<void> {
    for (const hook of this.list()) {
      const sp = `hook_${hook.order}_${hook.name.replace(/[^a-z0-9_]/gi, '_')}`.slice(0, 60);
      await ctx.client.query(`SAVEPOINT ${sp}`);
      try {
        await hook.run(ctx);
        await ctx.client.query(`RELEASE SAVEPOINT ${sp}`);
      } catch (err) {
        await ctx.client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        // Name and error class only: hook errors may carry row data.
        this.logger.warn(`finish hook "${hook.name}" failed: ${(err as Error)?.name ?? 'Error'}`);
      }
    }
  }
}
