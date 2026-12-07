/**
 * Live runner configuration, read lazily from the environment (same style as config.ts: importing the runner
 * registry in a unit test must not require these). There is deliberately NO default for the egress network: without
 * an operator-provisioned, firewalled network the live runners report 'not_assessed' instead of using a default
 * docker bridge that could reach internal ranges.
 */
export interface LiveConfig {
  dockerBin: string;
  /** Name of the firewalled docker network live containers join. null = not configured -> not_assessed. */
  egressNetwork: string | null;
  images: { lighthouse: string; zap: string; axe: string; k6: string };
  /** uid:gid for the ZAP image (its own non-root user; verify on pin). */
  zapUser: string;
  tmpRoot: string | undefined;
  /** Paths measured/crawled/loaded. Default ['/']. Validated: absolute path, no query string. */
  pagePaths: string[];
  apiBaseUrl: string;
  /** Worker token with scope 'live'. null = not configured -> not_assessed. */
  liveToken: string | null;
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,255}$/;
const PATH_RE = /^\/[A-Za-z0-9._~/%@:+-]{0,200}$/;
const USER_RE = /^[0-9]{1,6}:[0-9]{1,6}$/;

export function loadLiveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const image = (key: string, dflt: string): string => {
    const v = env[key]?.trim();
    return v && IMAGE_RE.test(v) ? v : dflt;
  };
  const net = env.LIVE_EGRESS_NETWORK?.trim();
  const paths = (env.LIVE_PAGE_PATHS ?? '/')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => PATH_RE.test(p))
    .slice(0, 5);
  const zapUser = env.LIVE_ZAP_USER?.trim();
  return {
    dockerBin: env.DOCKER_BIN?.trim() || 'docker',
    // 'host' and 'none' are refused by the container builder too; reject here for a clearer reason.
    egressNetwork: net && NAME_RE.test(net) && net !== 'host' && net !== 'none' && net !== 'bridge' ? net : null,
    images: {
      lighthouse: image('LIVE_IMAGE_LIGHTHOUSE', 'audit-live-lighthouse:local'),
      zap: image('LIVE_IMAGE_ZAP', 'audit-live-zap:local'),
      axe: image('LIVE_IMAGE_AXE', 'audit-live-axe:local'),
      k6: image('LIVE_IMAGE_K6', 'audit-live-k6:local'),
    },
    zapUser: zapUser && USER_RE.test(zapUser) ? zapUser : '1000:1000',
    tmpRoot: env.LIVE_TMP_DIR?.trim() || undefined,
    pagePaths: paths.length > 0 ? paths : ['/'],
    apiBaseUrl: env.API_INTERNAL_URL?.trim() || 'http://localhost:4000',
    liveToken: env.LIVE_WORKER_TOKEN?.trim() || null,
  };
}
