import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { DbModule } from '../db/db.module';
import { SarifController } from './sarif.controller';
import { SarifService } from './sarif.service';

@Module({
  imports: [DbModule, AuthModule],
  controllers: [SarifController],
  providers: [SarifService],
})
export class SarifModule {}
