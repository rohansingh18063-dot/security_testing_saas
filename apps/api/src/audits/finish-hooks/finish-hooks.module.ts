import { Global, Module } from '@nestjs/common';
import { AuditFinishHooksRegistry } from './audit-finish-hooks.registry';

/** Global so any module can register a finish hook without importing it explicitly. */
@Global()
@Module({
  providers: [AuditFinishHooksRegistry],
  exports: [AuditFinishHooksRegistry],
})
export class FinishHooksModule {}
