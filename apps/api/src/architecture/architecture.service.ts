import { Injectable, NotFoundException } from '@nestjs/common';
import { MAX_ARCH_EDGES_PER_DIAGRAM, MAX_ARCH_NODES_PER_DIAGRAM } from '@audit/shared';
import type { ArchitectureDiagramKind, ArchitectureGraphDto, CodeQualityDto } from '@audit/shared';
import type { AuthUser } from '../auth';
import { DbService } from '../db/db.service';
import { toGraphDto, toQualityDto } from './architecture.mapper';
import type { EdgeRow, NodeRow } from './architecture.mapper';

type Q = { query: (sql: string, params: unknown[]) => Promise<{ rowCount: number | null }> };

/**
 * Public (session) reads. Tenant data only through withTenant (RLS); every value is a bound parameter. The audit row
 * is looked up first, so an audit of another organization is a plain 404 (RLS hides it), indistinguishable from a
 * missing one. Graph content is never logged.
 */
@Injectable()
export class ArchitectureService {
  constructor(private readonly db: DbService) {}

  async graph(user: AuthUser, auditId: string, diagram: ArchitectureDiagramKind): Promise<ArchitectureGraphDto> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await this.assertAudit(client, user.orgId, auditId);
      // cap + 1 rows: the extra row only proves that data was cut, the mapper drops it.
      const nodes = await client.query<NodeRow>(
        `SELECT node_key, label, kind, file_count
           FROM architecture_nodes
          WHERE audit_id = $1::uuid AND org_id = $2::uuid AND diagram = $3::text
          ORDER BY file_count DESC, node_key
          LIMIT $4::int`,
        [auditId, user.orgId, diagram, MAX_ARCH_NODES_PER_DIAGRAM + 1],
      );
      const edges = await client.query<EdgeRow>(
        `SELECT from_key, to_key, kind, evidence, file_path, line, note
           FROM architecture_edges
          WHERE audit_id = $1::uuid AND org_id = $2::uuid AND diagram = $3::text
          ORDER BY from_key, to_key, kind, evidence, file_path NULLS FIRST, line NULLS FIRST
          LIMIT $4::int`,
        [auditId, user.orgId, diagram, MAX_ARCH_EDGES_PER_DIAGRAM + 1],
      );
      // NOTE: the worker's own per-diagram 'truncated' flag is not persisted by migration 0017 (no column), so
      // `truncated` here only reflects hitting the read caps. See integration/b5-api-architecture.md.
      return toGraphDto(auditId, diagram, nodes.rows, edges.rows);
    });
  }

  /** Returns null when the audit exists but no metrics were stored (module not run / not finished). */
  async quality(user: AuthUser, auditId: string): Promise<CodeQualityDto | null> {
    return this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      await this.assertAudit(client, user.orgId, auditId);
      const r = await client.query<{ metrics: unknown; truncated: boolean }>(
        `SELECT metrics, truncated FROM code_metrics WHERE audit_id = $1::uuid AND org_id = $2::uuid`,
        [auditId, user.orgId],
      );
      const row = r.rows[0];
      return row ? toQualityDto(auditId, row.metrics, row.truncated) : null;
    });
  }

  private async assertAudit(client: Q, orgId: string, auditId: string): Promise<void> {
    const a = await client.query('SELECT 1 FROM audits WHERE id = $1::uuid AND org_id = $2::uuid', [auditId, orgId]);
    if (a.rowCount === 0) throw new NotFoundException('Audit not found');
  }
}
