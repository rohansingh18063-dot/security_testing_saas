/**
 * MONITORING_ENABLED (default OFF). Scheduled re-scans start real audits and use compute, so they are opt-in per
 * deployment. Off means: schedules can still be created, edited, paused and listed (the UI says "nothing runs yet"),
 * but the scheduler claims nothing and the rescan worker does not start audits (a queued job is recorded as
 * skipped / feature_disabled, never silently dropped).
 */
export function isMonitoringEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MONITORING_ENABLED === 'true';
}
