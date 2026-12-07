/**
 * Live-scan flag and wiring tokens. FEATURE_LIVE_SCAN_ENABLED is OFF unless the string is exactly 'true'
 * (case-sensitive, so 'TRUE', '1', 'yes' and a typo all mean off: fail closed).
 * Read at call time so tests and late env loading work (same style as github.config.ts).
 */
export const LIVE_FLAG_ENV = 'FEATURE_LIVE_SCAN_ENABLED';
/** Emergency platform-wide stop that needs no database: set LIVE_SCAN_GLOBAL_KILL=true and restart/redeploy. */
export const LIVE_ENV_KILL = 'LIVE_SCAN_GLOBAL_KILL';

export function isLiveScanEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LIVE_FLAG_ENV] === 'true';
}

export function isEnvKillActive(env: NodeJS.ProcessEnv = process.env): boolean {
  // Inverse polarity on purpose: anything that is not clearly 'false'/empty counts as ON for a kill switch.
  const v = env[LIVE_ENV_KILL];
  return v !== undefined && v.trim() !== '' && v.trim().toLowerCase() !== 'false';
}

/** Comma-separated public resolvers for the verifier ("1.1.1.1,8.8.8.8"). Optional. */
export function liveDnsServers(env: NodeJS.ProcessEnv = process.env): string[] | undefined {
  const raw = env.LIVE_DNS_SERVERS?.trim();
  if (!raw) return undefined;
  const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length > 0 ? list : undefined;
}

/** Operator (platform) token for the GLOBAL kill switch endpoint. Absent = the endpoint answers 404/disabled. */
export const LIVE_OPERATOR_TOKEN_ENV = 'LIVE_OPERATOR_TOKEN';

export const DNS_PORT = Symbol('LIVE_DNS_PORT');
export const HTTP_FETCH_PORT = Symbol('LIVE_HTTP_FETCH_PORT');
export const LIVE_CLOCK = Symbol('LIVE_CLOCK');
/** Injectable clock so cooldown/TTL tests need no fake timers. */
export type Clock = () => Date;
