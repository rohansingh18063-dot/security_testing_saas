import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { T2Controller } from './t2.controller';
import { T2ScopeService } from './t2-scope.service';

/**
 * Phase 3d: read API for the T2 modules (02, 11, 19, 20, 12). Must be added to AppModule imports (integrator).
 * No tables of its own: it reads audit_modules.result_summary, audit_findings and check inputs through
 * DbService.withTenant (RLS). No migration (0023 is reserved for 3d but not needed by this design).
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [T2Controller],
  providers: [T2ScopeService],
})
export class T2Module {}
