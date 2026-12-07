import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { ResidencySetRequestSchema } from '@audit/shared';
import type { ResidencyDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { RESIDENCY_CONFIG } from './residency.config';
import type { ResidencyConfig } from './residency.config';
import { servedHere } from './region-router';

const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';
const CACHE_MS = 60_000;

type Row = { region: string; locked_at: Date | null };

/**
 * The org's data region: choose it, lock it, ask where it is.
 *  - Owner chooses a region until the first customer data is stored; `lockRegion()` (called by the first-data hook, see
 *    integration note) then freezes it. After that only an operator-run data migration can change it (DB trigger).
 *  - No row = the org never chose = the deployment default applies (source 'default').
 *  - Under RESIDENCY_ENFORCEMENT=enforce an org may only choose THIS deployment's region from the app (it cannot move itself
 *    to another cell; that is an operator action), which prevents self-lockout.
 */
@Injectable()
export class ResidencyService {
  private readonly cache = new Map<string, { region: string; until: number }>();

  constructor(
    private readonly db: DbService,
    @Inject(RESIDENCY_CONFIG) readonly config: ResidencyConfig,
  ) {}

  async get(user: AuthUser): Promise<ResidencyDto> {
    const row = await this.row(user.orgId, user.userId);
    return this.toDto(row);
  }

  async setRegion(user: AuthUser, rawBody: unknown): Promise<ResidencyDto> {
    const parsed = ResidencySetRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid request: region: must be a region id such as eu or us');
    const region = parsed.data.region;
    if (!this.config.enabledRegions.includes(region)) throw new BadRequestException('region: not available');
    if (this.config.enforcement === 'enforced' && !servedHere(this.config, region)) {
      // Moving to another cell is an operator action; accepting it here would lock the owner out of this cell.
      throw new BadRequestException('region: this deployment can only hold data for its own region; contact support to move');
    }

    const row = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (c) => {
      // The WHERE keeps a locked row untouched: 0 rows returned means locked. The DB trigger is the second line of defence.
      const r = await c.query<Row>(
        `INSERT INTO org_residency (org_id, region, set_by) VALUES ($1::uuid, $2, $3::uuid)
         ON CONFLICT (org_id) DO UPDATE SET region = EXCLUDED.region, set_by = EXCLUDED.set_by, updated_at = now()
           WHERE org_residency.locked_at IS NULL
         RETURNING region, locked_at`,
        [user.orgId, region, user.userId],
      );
      if (r.rows.length === 0) throw new ConflictException('The data region is locked because data is already stored. Contact support to move it.');
      await c.query(
        `INSERT INTO audit_log (org_id, actor_user_id, action, resource_type, metadata)
         VALUES ($1::uuid, $2::uuid, 'residency.region_set', 'org_residency', $3::jsonb)`,
        [user.orgId, user.userId, JSON.stringify({ region })],
      );
      return r.rows[0]!;
    });
    this.cache.delete(user.orgId);
    return this.toDto(row);
  }

  /**
   * Freezes the effective region (writes the default if the org never chose). Idempotent. Call it from the code path that
   * stores the org's FIRST customer data (snapshot/upload ingest). Returns the locked region.
   */
  async lockRegion(orgId: string): Promise<string> {
    const region = await this.db.withTenant({ orgId, userId: SYSTEM_ACTOR }, async (c) => {
      const r = await c.query<Row>(
        `INSERT INTO org_residency (org_id, region, locked_at, set_by) VALUES ($1::uuid, $2, now(), $3::uuid)
         ON CONFLICT (org_id) DO UPDATE SET locked_at = coalesce(org_residency.locked_at, now()), updated_at = now()
         RETURNING region, locked_at`,
        [orgId, this.config.defaultRegion, SYSTEM_ACTOR],
      );
      return r.rows[0]!.region;
    });
    this.cache.set(orgId, { region, until: Date.now() + CACHE_MS });
    return region;
  }

  /** Effective region of an org (chosen or default). Cached 60 s: a region only changes through an operator migration. */
  async regionFor(orgId: string): Promise<string> {
    const hit = this.cache.get(orgId);
    if (hit && hit.until > Date.now()) return hit.region;
    const row = await this.row(orgId, SYSTEM_ACTOR);
    const region = row?.region ?? this.config.defaultRegion;
    this.cache.set(orgId, { region, until: Date.now() + CACHE_MS });
    return region;
  }

  /**
   * Residency guard for internal/worker paths: throws when this deployment must not handle the org's data.
   * No-op while enforcement is 'recorded_only'.
   */
  async assertServedHere(orgId: string): Promise<void> {
    if (this.config.enforcement !== 'enforced') return;
    const region = await this.regionFor(orgId);
    if (!servedHere(this.config, region)) throw new ForbiddenException('wrong_region: this organisation\'s data is handled in another region');
  }

  private async row(orgId: string, userId: string): Promise<Row | null> {
    return this.db.withTenant({ orgId, userId }, async (c) => {
      const r = await c.query<Row>('SELECT region, locked_at FROM org_residency WHERE org_id = $1::uuid', [orgId]);
      return r.rows[0] ?? null;
    });
  }

  private toDto(row: Row | null): ResidencyDto {
    return {
      region: row?.region ?? this.config.defaultRegion,
      source: row ? 'chosen' : 'default',
      lockedAt: row?.locked_at ? row.locked_at.toISOString() : null,
      enabledRegions: this.config.enabledRegions,
      deploymentRegion: this.config.deploymentRegion,
      enforcement: this.config.enforcement,
    };
  }
}
