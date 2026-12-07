import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { NodeDnsPort } from './dns-port';
import { KillSwitchService } from './kill-switch.service';
import { LiveAuditService } from './live-audit.service';
import { LiveGuardService } from './live-guard.service';
import { LiveInternalController, LiveOperatorController } from './live-internal.controller';
import { LiveTargetsController } from './live-targets.controller';
import { DNS_PORT, HTTP_FETCH_PORT, liveDnsServers } from './live-targets.config';
import { LiveTargetsRepo } from './live-targets.repo';
import { LiveTargetsService } from './live-targets.service';
import { OwnershipService } from './ownership.service';
import { PinnedHttpClient } from './pinned-connect';

/**
 * Live-scan safety layer (Phase 5a). Importing this module does NOT enable scanning: every route and the guard
 * check FEATURE_LIVE_SCAN_ENABLED (default false). Exports LiveGuardService/KillSwitchService for the 5b live
 * worker module (queue producer must call authorize() at job START, not at enqueue time).
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [LiveTargetsController, LiveInternalController, LiveOperatorController],
  providers: [
    LiveTargetsRepo,
    LiveAuditService,
    KillSwitchService,
    OwnershipService,
    LiveGuardService,
    LiveTargetsService,
    { provide: DNS_PORT, useFactory: () => new NodeDnsPort(liveDnsServers()) },
    { provide: HTTP_FETCH_PORT, useClass: PinnedHttpClient },
  ],
  exports: [LiveGuardService, KillSwitchService, LiveTargetsRepo],
})
export class LiveTargetsModule {}
