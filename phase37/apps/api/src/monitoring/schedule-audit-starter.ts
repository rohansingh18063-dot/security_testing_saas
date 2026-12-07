import { Injectable } from '@nestjs/common';
import { AuditsService } from '../audits/audits.service';
import type { MonitoringAuditStarter } from './monitoring.ports';

/** Same placeholder session id convention as other background actors; no real session exists for a schedule. */
const NO_SESSION_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Default starter: calls the normal AuditsService.create, so a scheduled audit goes through exactly the same plan
 * computation, module eligibility, permission and queueing code as a manual one (no second code path to keep in sync).
 * The acting user is the schedule's creator with the LEAST privileged role ('member'): a schedule never runs with
 * more rights than a person clicking "start audit".
 *
 * TODO(verify on integration): AuditsService.create takes an AuthUser; confirm it does not read sessionId, and that
 * the creator still belongs to the org (a removed member's schedule should be paused; open question).
 * Requires AuditsModule to export AuditsService (it does not today: integration note).
 */
@Injectable()
export class ScheduleAuditStarter implements MonitoringAuditStarter {
  constructor(private readonly audits: AuditsService) {}

  async start(input: { orgId: string; userId: string; projectId: string; profile: 'quick' | 'standard' | 'deep' }): Promise<{ auditId: string }> {
    const dto = await this.audits.create(
      { userId: input.userId, orgId: input.orgId, role: 'member', sessionId: NO_SESSION_ID },
      { projectId: input.projectId, profile: input.profile }, // no snapshotId: the service picks the latest
    );
    return { auditId: dto.id };
  }
}
