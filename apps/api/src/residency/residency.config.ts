import { CryptoKeysError } from '../crypto-keys/crypto-keys.errors';

/**
 * Data residency configuration. Errors name the variable only.
 *
 *  DEPLOYMENT_REGION         required in production; defaults to 'dev' when NODE_ENV is development or test. The region this deployment ("cell": API + workers + DB + storage + queue) runs in.
 *  DATA_REGIONS_ENABLED      comma list of region ids orgs may choose. Default: just DEPLOYMENT_REGION.
 *  DEFAULT_DATA_REGION       region assumed for an org that never chose. Default: DEPLOYMENT_REGION.
 *  RESIDENCY_ENFORCEMENT     'enforce' | 'record_only' (default 'record_only'). 'enforce' refuses requests for orgs whose
 *                            region differs from DEPLOYMENT_REGION. Turn it on only when a second cell actually exists
 *                            and a router sends each org to its own cell; otherwise orgs that choose another region lock
 *                            themselves out of the only cell.
 *  REGION_STORAGE_BUCKETS    "eu=audit-eu,us=audit-us": object-store bucket per region (names only, no credentials).
 *  RESIDENCY_QUEUE_MODE      'cell' (default: queue names unchanged, each cell has its own Redis) |
 *                            'suffix' (shared Redis: queue name gets ".<region>").
 */
export interface ResidencyConfig {
  deploymentRegion: string;
  enabledRegions: string[];
  defaultRegion: string;
  enforcement: 'enforced' | 'recorded_only';
  storageBuckets: Map<string, string>;
  queueMode: 'cell' | 'suffix';
}

export const RESIDENCY_CONFIG = Symbol('RESIDENCY_CONFIG');
const REGION_RE = /^[a-z]{2,4}(-[a-z0-9]{2,12}){0,2}$/;
const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export function loadResidencyConfig(env: NodeJS.ProcessEnv = process.env): ResidencyConfig {
  // Dev/test convenience: the Phase 1/2 stack must boot without new variables. Never applies in production or when NODE_ENV is unset.
  const devLike = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const deploymentRegion = env.DEPLOYMENT_REGION?.trim() || (devLike ? 'dev' : undefined);
  if (!deploymentRegion || !REGION_RE.test(deploymentRegion)) {
    throw new CryptoKeysError('kek_config_invalid', 'DEPLOYMENT_REGION is required and must be a region id such as eu');
  }
  const listRaw = env.DATA_REGIONS_ENABLED?.trim();
  const enabledRegions = listRaw ? [...new Set(listRaw.split(',').map((s) => s.trim()).filter(Boolean))] : [deploymentRegion];
  if (enabledRegions.length === 0 || enabledRegions.some((r) => !REGION_RE.test(r))) {
    throw new CryptoKeysError('kek_config_invalid', 'DATA_REGIONS_ENABLED must be a comma list of region ids');
  }
  if (!enabledRegions.includes(deploymentRegion)) {
    throw new CryptoKeysError('kek_config_invalid', 'DATA_REGIONS_ENABLED must include DEPLOYMENT_REGION');
  }
  const defaultRegion = env.DEFAULT_DATA_REGION?.trim() || deploymentRegion;
  if (!enabledRegions.includes(defaultRegion)) {
    throw new CryptoKeysError('kek_config_invalid', 'DEFAULT_DATA_REGION must be one of DATA_REGIONS_ENABLED');
  }
  const mode = env.RESIDENCY_ENFORCEMENT?.trim() || 'record_only';
  if (mode !== 'enforce' && mode !== 'record_only') {
    throw new CryptoKeysError('kek_config_invalid', 'RESIDENCY_ENFORCEMENT must be enforce or record_only');
  }
  const queueMode = env.RESIDENCY_QUEUE_MODE?.trim() || 'cell';
  if (queueMode !== 'cell' && queueMode !== 'suffix') {
    throw new CryptoKeysError('kek_config_invalid', 'RESIDENCY_QUEUE_MODE must be cell or suffix');
  }
  const storageBuckets = parseRegionMap(env.REGION_STORAGE_BUCKETS, 'REGION_STORAGE_BUCKETS');
  for (const [region, bucket] of storageBuckets) {
    if (!enabledRegions.includes(region)) throw new CryptoKeysError('kek_config_invalid', 'REGION_STORAGE_BUCKETS names a region that is not enabled');
    if (!BUCKET_RE.test(bucket)) throw new CryptoKeysError('kek_config_invalid', 'REGION_STORAGE_BUCKETS has an invalid bucket name');
  }
  return {
    deploymentRegion,
    enabledRegions,
    defaultRegion,
    enforcement: mode === 'enforce' ? 'enforced' : 'recorded_only',
    storageBuckets,
    queueMode,
  };
}

/** "eu=a,us=b" -> Map. Duplicate regions and malformed pairs throw (variable name only). */
export function parseRegionMap(raw: string | undefined, varName: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw || raw.trim() === '') return out;
  for (const pair of raw.split(',')) {
    const m = /^\s*([^=\s]+)\s*=\s*([^=\s]+)\s*$/.exec(pair);
    if (!m || !REGION_RE.test(m[1]!) || out.has(m[1]!)) throw new CryptoKeysError('kek_config_invalid', `${varName} must look like eu=value,us=value`);
    out.set(m[1]!, m[2]!);
  }
  return out;
}
