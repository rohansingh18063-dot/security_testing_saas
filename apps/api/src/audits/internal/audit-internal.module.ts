import { Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module';
import { QueueModule } from '../../queue/queue.module';
import { AuditEventsModule } from '../events/audit-events.module';
import { AuditInternalController } from './audit-internal.controller';
import { AuditInternalService } from './audit-internal.service';
import { DependenciesInternalController } from './dependencies-internal.controller';
import { DependenciesInternalService } from './dependencies-internal.service';
import { FindingsInternalController } from './findings-internal.controller';
import { FindingsInternalService } from './findings-internal.service';
import { ReconcilerService } from './reconciler.service';

/**
 * Worker -> API path for the audit engine. Deliberately no SessionGuard: the controller is authenticated
 * by the signed worker token (WorkerTokenGuard is applied on the controller itself). ConfigModule is global.
 */
@Module({
  imports: [DbModule, QueueModule, AuditEventsModule],
  controllers: [AuditInternalController, FindingsInternalController, DependenciesInternalController],
  providers: [AuditInternalService, FindingsInternalService, DependenciesInternalService, ReconcilerService],
  exports: [AuditInternalService],
})
export class AuditInternalModule {}
