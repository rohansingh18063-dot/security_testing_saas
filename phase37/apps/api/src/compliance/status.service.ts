import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { STATUS_IMPACTS } from '@audit/shared';
import type {
  ComponentState,
  IncidentState,
  PostIncidentRequest,
  PostIncidentUpdateRequest,
  PublicIncident,
  PublicStatusDto,
  StatusImpact,
} from '@audit/shared';
import { DbService } from '../db/db.service';

type IncidentRow = {
  id: string;
  title: string;
  impact: StatusImpact;
  status: IncidentState;
  component_keys: string[];
  started_at: Date;
  resolved_at: Date | null;
};

const CACHE_MS = 15_000; // the public endpoint is unauthenticated: absorb bursts without a DB query per request
const RECENT_DAYS = 90;

/** Higher = worse. A component takes the worst impact among its OPEN incidents. */
export function worstState(impacts: readonly StatusImpact[]): ComponentState {
  let best: ComponentState = 'operational';
  let bestRank = -1;
  for (const i of impacts) {
    const rank = STATUS_IMPACTS.indexOf(i);
    if (rank > bestRank) {
      bestRank = rank;
      best = i;
    }
  }
  return best;
}

/**
 * Public status page data and the manual posting used by staff.
 *  - Nothing here is measured: it is what staff have posted. 'operational' means "no open incident is posted".
 *  - Public output contains only the posted text (validated against credential shapes at the API edge) and
 *    component names. No tenant data exists in these tables.
 *  - Incident updates are append-only; a resolved incident cannot be reopened (post a new one).
 */
@Injectable()
export class StatusService {
  private cache: { at: number; value: PublicStatusDto } | null = null;

  constructor(private readonly db: DbService) {}

  async getPublicStatus(now: Date = new Date()): Promise<PublicStatusDto> {
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS && this.cache.at <= now.getTime()) return this.cache.value;

    const value = await this.db.withoutTenant(async (client) => {
      const comps = await client.query(
        `SELECT key, name, description FROM status_components ORDER BY sort_order, name`,
      );
      const inc = await client.query(
        `SELECT id, title, impact, status, component_keys, started_at, resolved_at
           FROM status_incidents
          WHERE status <> 'resolved' OR resolved_at > $1::timestamptz - make_interval(days => $2::int)
          ORDER BY started_at DESC
          LIMIT 100`,
        [now.toISOString(), RECENT_DAYS],
      );
      const ids = (inc.rows as IncidentRow[]).map((r) => r.id);
      const upd =
        ids.length === 0
          ? { rows: [] as { incident_id: string; status: IncidentState; body: string; posted_at: Date }[] }
          : await client.query(
              `SELECT incident_id, status, body, posted_at FROM status_incident_updates
                WHERE incident_id = ANY($1::uuid[]) ORDER BY posted_at ASC`,
              [ids],
            );

      const incidents: PublicIncident[] = (inc.rows as IncidentRow[]).map((r) => ({
        id: r.id,
        title: r.title,
        impact: r.impact,
        status: r.status,
        componentKeys: r.component_keys,
        startedAt: r.started_at.toISOString(),
        resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
        updates: (upd.rows as { incident_id: string; status: IncidentState; body: string; posted_at: Date }[])
          .filter((u) => u.incident_id === r.id)
          .map((u) => ({ status: u.status, body: u.body, postedAt: u.posted_at.toISOString() })),
      }));
      const open = incidents.filter((i) => i.status !== 'resolved');
      const dto: PublicStatusDto = {
        generatedAt: now.toISOString(),
        components: (comps.rows as { key: string; name: string; description: string }[]).map((c) => ({
          key: c.key,
          name: c.name,
          description: c.description,
          state: worstState(open.filter((i) => i.componentKeys.includes(c.key)).map((i) => i.impact)),
        })),
        openIncidents: open,
        recentIncidents: incidents.filter((i) => i.status === 'resolved'),
      };
      return dto;
    });
    this.cache = { at: now.getTime(), value };
    return value;
  }

  async postIncident(staffId: string, req: PostIncidentRequest): Promise<{ id: string }> {
    const id = await this.db.withoutTenant(async (client) => {
      const known = await client.query(`SELECT key FROM status_components WHERE key = ANY($1::text[])`, [req.componentKeys]);
      if (known.rows.length !== new Set(req.componentKeys).size) throw new BadRequestException('Unknown component key');
      const { rows } = await client.query(
        `INSERT INTO status_incidents (title, impact, status, component_keys, created_by)
         VALUES ($1, $2, $3, $4::text[], $5) RETURNING id`,
        [req.title, req.impact, req.status, [...new Set(req.componentKeys)], staffId],
      );
      await client.query(
        `INSERT INTO status_incident_updates (incident_id, status, body, posted_by) VALUES ($1::uuid, $2, $3, $4)`,
        [rows[0].id, req.status, req.body, staffId],
      );
      return rows[0].id as string;
    });
    this.cache = null; // staff must see their post immediately
    return { id };
  }

  async postUpdate(staffId: string, incidentId: string, req: PostIncidentUpdateRequest): Promise<void> {
    await this.db.withoutTenant(async (client) => {
      const cur = await client.query(`SELECT status FROM status_incidents WHERE id = $1::uuid FOR UPDATE`, [incidentId]);
      if (cur.rows.length === 0) throw new NotFoundException('Incident not found');
      if (cur.rows[0].status === 'resolved') {
        throw new ConflictException('This incident is resolved. Post a new incident instead.');
      }
      await client.query(
        `INSERT INTO status_incident_updates (incident_id, status, body, posted_by) VALUES ($1::uuid, $2, $3, $4)`,
        [incidentId, req.status, req.body, staffId],
      );
      await client.query(
        `UPDATE status_incidents
            SET status = $2, resolved_at = CASE WHEN $2 = 'resolved' THEN now() ELSE NULL END
          WHERE id = $1::uuid`,
        [incidentId, req.status],
      );
    });
    this.cache = null;
  }
}
