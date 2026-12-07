import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { SecurityModulesController } from './security-modules.controller';
import { SecurityModulesService } from './security-modules.service';

// Must be added to AppModule imports (owned by the integrator).
@Module({
  imports: [DbModule, AuthModule],
  controllers: [SecurityModulesController],
  providers: [SecurityModulesService],
})
export class SecurityModulesModule {}
