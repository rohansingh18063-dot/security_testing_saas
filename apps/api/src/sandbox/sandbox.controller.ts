import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { SandboxOptInRequestSchema, SandboxRunRequestSchema } from '@audit/shared';
import type { SandboxGateStatusDto, SandboxRunDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import type { ExecCheckResult } from './sandbox-checks';
import { SandboxGateGuard } from './sandbox-gate.guard';
import { SandboxService } from './sandbox.service';

/**
 * Public (session + CSRF) routes under /v1/sandbox. POST routes are covered by the global CsrfGuard.
 * Reading gate status and past runs is always allowed (so the page can explain why it is off);
 * everything that can start code needs SandboxGateGuard. NOT APPROVED to run customer code until G4 passes.
 */
@Controller('sandbox')
@UseGuards(SessionGuard)
export class SandboxController {
  constructor(private readonly svc: SandboxService) {}

  @Get('gate')
  @RequirePermission('audits.read')
  gate(@CurrentUser() user: AuthUser): Promise<SandboxGateStatusDto> {
    return this.svc.gateStatus(user);
  }

  /** Owner only: record the org's opt-in. Does not by itself enable anything (all four gate layers apply). */
  @Post('opt-in')
  @HttpCode(200)
  @RequirePermission('sandbox.manage')
  optIn(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<SandboxGateStatusDto> {
    const p = SandboxOptInRequestSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException('You must acknowledge the risk to opt in.');
    return this.svc.setOptIn(user, true, p.data.noticeVersion);
  }

  @Post('opt-out')
  @HttpCode(200)
  @RequirePermission('sandbox.manage')
  optOut(@CurrentUser() user: AuthUser): Promise<SandboxGateStatusDto> {
    return this.svc.setOptIn(user, false, 'opt-out');
  }

  /** Owner only: acknowledge the CURRENT G4 report reference. */
  @Post('g4-acknowledge')
  @HttpCode(200)
  @RequirePermission('sandbox.manage')
  acknowledge(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<SandboxGateStatusDto> {
    const p = SandboxOptInRequestSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException('You must acknowledge the risk to continue.');
    return this.svc.acknowledgeG4(user, p.data.noticeVersion);
  }

  @Post('runs')
  @RequirePermission('audits.run')
  @UseGuards(SandboxGateGuard)
  request(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<SandboxRunDto> {
    const p = SandboxRunRequestSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException(`Invalid request: ${p.error.issues.map((i) => i.path.join('.') || 'body').join(', ')}`);
    return this.svc.requestRun(user, p.data);
  }

  @Get('runs')
  @RequirePermission('audits.read')
  list(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<SandboxRunDto[]> {
    if (projectId !== undefined && !/^[0-9a-f-]{36}$/i.test(projectId)) throw new BadRequestException('projectId must be a UUID');
    return this.svc.listRuns(user, projectId);
  }

  @Get('runs/:id')
  @RequirePermission('audits.read')
  one(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<SandboxRunDto> {
    return this.svc.getRun(user, id);
  }

  @Get('runs/:id/checks')
  @RequirePermission('audits.read')
  checks(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ExecCheckResult[]> {
    return this.svc.executeChecks(user, id);
  }
}
