import { Global, Module } from '@nestjs/common';
import { DbService } from './db.service';

/** Global so feature modules can inject DbService without importing DbModule. */
@Global()
@Module({
  providers: [DbService],
  exports: [DbService],
})
export class DbModule {}
