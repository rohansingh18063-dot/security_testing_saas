import { CryptoKeysError } from '../crypto-keys/crypto-keys.errors';
import type { ResidencyConfig } from './residency.config';

/**
 * Pure routing helpers: given an org's region, which bucket and which queue name must be used. No I/O.
 * Every function FAILS CLOSED: an unknown region or a region without a configured bucket throws, it never falls back to
 * "some other bucket" (a silent fallback is exactly the residency violation this exists to prevent).
 *
 * The storage layer (apps/api/src/storage) and the queue producers are existing live code and are not edited by 7b; the
 * integrator makes them call these (docs/key-management.md section 8 lists the exact call sites).
 */

export function bucketForRegion(cfg: ResidencyConfig, region: string): string {
  if (!cfg.enabledRegions.includes(region)) throw new CryptoKeysError('invalid_input', 'region is not enabled');
  const b = cfg.storageBuckets.get(region);
  if (!b) throw new CryptoKeysError('kek_config_invalid', 'no storage bucket is configured for this region');
  return b;
}

/**
 * Queue name for a job of an org in `region`. In 'cell' mode names are unchanged (the cell's own Redis only ever holds that
 * cell's orgs). In 'suffix' mode the region is appended so two regions can share one Redis without sharing workers.
 */
export function queueNameForRegion(cfg: ResidencyConfig, baseQueue: string, region: string): string {
  if (!cfg.enabledRegions.includes(region)) throw new CryptoKeysError('invalid_input', 'region is not enabled');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(baseQueue)) throw new CryptoKeysError('invalid_input', 'invalid queue name');
  return cfg.queueMode === 'suffix' ? `${baseQueue}.${region}` : baseQueue;
}

/** True when this deployment may process data of an org in `region` (only meaningful under enforcement). */
export function servedHere(cfg: ResidencyConfig, region: string): boolean {
  return region === cfg.deploymentRegion;
}
