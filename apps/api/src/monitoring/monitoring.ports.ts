import type { MonitoringProfile, MonitoringRescanJobData } from '@audit/shared';

/**
 * Ports that keep the monitoring module independent of live files it does not own. The module wires the default
 * implementations; tests substitute fakes.
 */

/** Starts one audit of the project's LATEST stored snapshot, on behalf of the schedule's creator. */
export interface MonitoringAuditStarter {
  /**
   * Throws an HttpException-shaped error on refusal. 404/400 mean "nothing to scan" (no snapshot / project gone);
   * anything else is a start failure.
   */
  start(input: { orgId: string; userId: string; projectId: string; profile: MonitoringProfile }): Promise<{ auditId: string }>;
}
export const MONITORING_AUDIT_STARTER = Symbol('MONITORING_AUDIT_STARTER');

/** Producer side of the 'monitoring-rescan' queue. */
export interface RescanQueue {
  /** jobId makes re-enqueue of the same (schedule, slot) a no-op. */
  enqueue(job: MonitoringRescanJobData): Promise<void>;
}
export const RESCAN_QUEUE = Symbol('RESCAN_QUEUE');
