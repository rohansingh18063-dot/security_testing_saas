import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DeliveryService } from './delivery.service';

const TICK_MS = 15_000;
const BATCH = 25;

/**
 * Polls for due deliveries and sends them. Safe with several API replicas: notification_claim_due() uses
 * FOR UPDATE SKIP LOCKED plus a 2-minute lease, so each delivery is picked by one replica at a time.
 * NOTIFICATIONS_DISPATCHER_ENABLED=false turns the loop off (e.g. on API replicas that should not make outbound
 * calls). Events are still stored in the outbox either way and are sent when a dispatcher runs.
 * The timer is unref()'d so it never keeps the process alive, and a tick that is still running is not re-entered.
 */
@Injectable()
export class NotificationDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DbService,
    private readonly delivery: DeliveryService,
  ) {}

  onModuleInit(): void {
    if (process.env.NOTIFICATIONS_DISPATCHER_ENABLED === 'false') {
      this.logger.log('notification dispatcher is disabled by configuration');
      return;
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Public so tests (and an admin "run now") can drive it without timers. Returns how many were handled. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      // withoutTenant is correct here: notification_claim_due is a SECURITY DEFINER function returning only ids.
      const claimed = await this.db.withoutTenant((client) =>
        client.query<{ delivery_id: string; org_id: string }>(`SELECT delivery_id, org_id FROM notification_claim_due($1)`, [BATCH]),
      );
      let handled = 0;
      for (const c of claimed.rows) {
        try {
          await this.delivery.processDelivery(c.org_id, c.delivery_id);
          handled++;
        } catch (e) {
          // Id and error class only. The lease expires and the delivery is picked up again.
          this.logger.warn(`delivery ${c.delivery_id} errored: ${(e as Error)?.name ?? 'Error'}`);
        }
      }
      return handled;
    } catch (e) {
      this.logger.warn(`dispatcher tick failed: ${(e as Error)?.name ?? 'Error'}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
