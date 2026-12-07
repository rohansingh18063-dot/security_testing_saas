import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { FinishHooksModule } from '../audits/finish-hooks/finish-hooks.module';
import { DbModule } from '../db/db.module';
import { AuditNotifyHook } from './audit-notify.hook';
import { DeliveryService } from './delivery.service';
import { DestinationsService } from './destinations.service';
import { DisabledEmailAdapter, EMAIL_ADAPTER } from './email.adapter';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { NotificationOutboxService } from './notification-outbox.service';
import { NotificationsController } from './notifications.controller';
import { SecretBox } from './secret-box';
import { DNS_RESOLVER, systemResolver } from './ssrf-guard';
import { SafeHttpsWebhookClient, WEBHOOK_HTTP_CLIENT } from './webhook-http.client';

/**
 * Notifications and signed outbound webhooks. Flow: audit finish hook -> outbox rows (same transaction) ->
 * dispatcher (polling, lease-claimed) -> DeliveryService -> SafeHttpsWebhookClient (SSRF-vetted, IP-pinned).
 * To plug in a real email provider, replace the EMAIL_ADAPTER provider (default: sends nothing, records
 * 'skipped / not_configured').
 * Exports NotificationOutboxService so other modules (e.g. monitoring) can emit events on their own tenant client.
 */
@Module({
  imports: [DbModule, AuthModule, FinishHooksModule],
  controllers: [NotificationsController],
  providers: [
    SecretBox,
    NotificationOutboxService,
    DestinationsService,
    DeliveryService,
    NotificationDispatcherService,
    AuditNotifyHook,
    { provide: DNS_RESOLVER, useValue: systemResolver },
    { provide: WEBHOOK_HTTP_CLIENT, useClass: SafeHttpsWebhookClient },
    { provide: EMAIL_ADAPTER, useClass: DisabledEmailAdapter },
  ],
  exports: [NotificationOutboxService],
})
export class NotificationsModule {}
