/**
 * Feature flag for the GitHub write scope, read from process.env at call time (same approach as github.config.ts:
 * plain functions outside DI so tests and late .env loading work).
 *
 * FEATURE_REMEDIATION_WRITE_ENABLED defaults to OFF. Only the exact string 'true' turns it on: '1', 'yes', 'TRUE'
 * and an unset variable all mean OFF, so a typo fails closed.
 */
export function isRemediationWriteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FEATURE_REMEDIATION_WRITE_ENABLED === 'true';
}

/** Public web origin, used only to build the (non-secret) upgrade-permissions link text; never sent to GitHub. */
export function getWebOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WEB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
}

/**
 * Window after which a delivery stuck in 'creating_branch' (a crashed request) may be taken over by a retry.
 * Shorter than this the retry is refused with already_in_progress so two requests never race on one patch.
 */
export const DELIVERY_CLAIM_STALE_MS = 10 * 60 * 1000;
