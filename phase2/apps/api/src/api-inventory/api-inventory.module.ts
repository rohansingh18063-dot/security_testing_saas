import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { ApiInventoryController } from './api-inventory.controller';
import { ApiInventoryInternalController } from './api-inventory-internal.controller';
import { ApiInventoryInternalService } from './api-inventory-internal.service';
import { ApiInventoryService } from './api-inventory.service';

/**
 * Modules 03 (API discovery) and 04 (Database static): public reads (session) and worker ingest (worker token,
 * scope 'audit', no session/CSRF). Must be added to AppModule imports (integrator). ConfigModule is global.
 * Worker-token verification is a plain function plus WorkerTokenGuard (needs Reflector, always available), as in
 * AuditInternalModule, so no extra import is needed for it.
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [ApiInventoryController, ApiInventoryInternalController],
  providers: [ApiInventoryService, ApiInventoryInternalService],
})
export class ApiInventoryModule {}
