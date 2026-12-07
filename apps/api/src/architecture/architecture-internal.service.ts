import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { ArchitectureIngestRequestSchema, QualityIngestRequestSchema } from '@audit/shared';
import type { ArchitectureIngestRequest, QualityIngestRequest } from '@audit/shared';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';

type DiagramSet = ArchitectureIngestRequest['diagrams'][number];

/** Node rows have 7 bound columns, edge rows 10: 500 rows = 3500 / 5000 parameters (Postgres limit 65535). */
const CHUNK_SIZE = 500;
const ARCH_MODULE = '10';
const QUALITY_MODULE = '09';
/** Stricter than the zod schema because migration 0017 has tighter CHECKs (a violation would be an opaque 500). */
const DB_MAX_KEY = 500;
const DB_MAX_PATH = 1000;
/** code_metrics CHECK is 2 MiB of jsonb text; keep a margin for jsonb re-serialisation. */
const MAX_METRICS_JSON_CHARS = 1_900_000;

interface SafeParseResult {
  success: boolean;
  data?: unknown;
  error?: { issues: { path: PropertyKey[]; code: string }[] };
}

/**
 * Privacy rule (same as DependenciesInternalService): never log or echo node labels, paths, keys or zod/Postgres
 * messages. Logs carry ids and counts only.
 */
@Injectable()
export class ArchitectureInternalService {
  private readonly logger = new Logger(ArchitectureInternalService.name);

  constructor(private readonly db: DbService) {}

  /** The controller has already verified the token is bound to `auditId`. Idempotent: a re-post inserts nothing new. */
  async ingestArchitecture(
    orgId: string,
    auditId: string,
    rawBody: unknown,
  ): Promise<{ nodesInserted: number; edgesInserted: number }> {
    const body = this.parse<ArchitectureIngestRequest>(ArchitectureIngestRequestSchema, rawBody);
    this.checkDbLimits(body);

    try {
      const out = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId, ARCH_MODULE);
        let nodesInserted = 0;
        let edgesInserted = 0;
        for (const d of body.diagrams) {
          for (let i = 0; i < d.nodes.length; i += CHUNK_SIZE) {
            nodesInserted += await this.insertNodes(client, orgId, auditId, d.diagram, d.nodes.slice(i, i + CHUNK_SIZE));
          }
          for (let i = 0; i < d.edges.length; i += CHUNK_SIZE) {
            edgesInserted += await this.insertEdges(client, orgId, auditId, d.diagram, d.edges.slice(i, i + CHUNK_SIZE));
          }
        }
        return { nodesInserted, edgesInserted };
      });
      this.logger.log(
        `Architecture ingested audit=${auditId} diagrams=${body.diagrams.length} nodes=${out.nodesInserted} edges=${out.edgesInserted}`,
      );
      return out;
    } catch (err) {
      throw this.mapError(err, `Architecture insert failed audit=${auditId}`, 'Could not store architecture');
    }
  }

  async ingestQuality(orgId: string, auditId: string, rawBody: unknown): Promise<{ stored: boolean }> {
    const body = this.parse<QualityIngestRequest>(QualityIngestRequestSchema, rawBody);
    const json = JSON.stringify(body.metrics);
    if (json.length > MAX_METRICS_JSON_CHARS) {
      throw new BadRequestException({ code: 'metrics_too_large', message: 'Metrics are too large' });
    }
    if (this.anyPathTooLong(body)) throw new BadRequestException('Invalid request: path too long');

    try {
      const stored = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId, QUALITY_MODULE);
        // One metrics row per audit (primary key); a re-post keeps the first one.
        const res = await client.query(
          `INSERT INTO code_metrics (audit_id, org_id, metrics, truncated)
           VALUES ($1::uuid, $2::uuid, $3::jsonb, $4::boolean)
           ON CONFLICT DO NOTHING`,
          [auditId, orgId, json, body.truncated],
        );
        return (res.rowCount ?? 0) > 0;
      });
      this.logger.log(`Quality metrics ingested audit=${auditId} stored=${stored} files=${body.metrics.filesAnalysed}`);
      return { stored };
    } catch (err) {
      throw this.mapError(err, `Quality insert failed audit=${auditId}`, 'Could not store code metrics');
    }
  }

  /** Paths and issue codes only: some zod messages echo the input. */
  private parse<T>(schema: { safeParse: (v: unknown) => SafeParseResult }, raw: unknown): T {
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) {
      const details = (parsed.error?.issues ?? []).map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    return parsed.data as T;
  }

  /**
   * Rejects what the zod schema allows but migration 0017 would refuse: keys over 500 chars, paths over 1000 chars,
   * and an edge of kind 'inferred' claiming evidence 'confirmed' (a heuristic must never be stored as proven).
   */
  private checkDbLimits(body: ArchitectureIngestRequest): void {
    for (const d of body.diagrams) {
      for (const n of d.nodes) {
        if (n.id.length > DB_MAX_KEY) throw new BadRequestException('Invalid request: node id too long');
      }
      for (const e of d.edges) {
        if (e.from.length > DB_MAX_KEY || e.to.length > DB_MAX_KEY) {
          throw new BadRequestException('Invalid request: edge key too long');
        }
        if (e.file !== null && e.file.length > DB_MAX_PATH) throw new BadRequestException('Invalid request: path too long');
        if (e.kind === 'inferred' && e.evidence === 'confirmed') {
          throw new BadRequestException('Invalid request: an inferred edge cannot be confirmed');
        }
      }
    }
  }

  private anyPathTooLong(body: QualityIngestRequest): boolean {
    const m = body.metrics;
    const long = (p: string) => p.length > DB_MAX_PATH;
    return (
      m.largeFiles.some((x) => long(x.file)) ||
      m.complexFunctions.some((x) => long(x.file)) ||
      m.circularDependencies.some((c) => c.some(long)) ||
      m.orphanModules.some(long)
    );
  }

  /**
   * Lock order matches DependenciesInternalService: audit row (shared), then module row. The module must be
   * 'running'; anything else is a 409 (late posts after a timeout are dropped by design).
   */
  private async lockRunningModule(client: PoolClient, orgId: string, auditId: string, moduleId: string): Promise<void> {
    const audit = await client.query('SELECT 1 FROM audits WHERE id = $1 AND org_id = $2 FOR SHARE', [auditId, orgId]);
    if (audit.rowCount === 0) throw new NotFoundException('Audit not found');

    const mod = await client.query<{ status: string }>(
      `SELECT status FROM audit_modules
        WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 FOR UPDATE`,
      [auditId, moduleId, orgId],
    );
    if (!mod.rows[0]) throw new ConflictException('Module is not part of this audit');
    if (mod.rows[0].status !== 'running') {
      throw new ConflictException(`Module is ${mod.rows[0].status}, not running`);
    }
  }

  private async insertNodes(
    client: PoolClient,
    orgId: string,
    auditId: string,
    diagram: string,
    chunk: DiagramSet['nodes'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 7;
    const params: unknown[] = [];
    const tuples = chunk.map((n, row) => {
      const b = row * COLS;
      params.push(orgId, auditId, diagram, n.id, n.label, n.kind, n.fileCount);
      // Explicit casts: node-pg sends untyped parameters.
      return `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,$${b + 6}::text,$${b + 7}::int)`;
    });
    // No conflict target: UNIQUE (audit_id, diagram, node_key) makes a re-post a no-op.
    const res = await client.query(
      `INSERT INTO architecture_nodes (org_id, audit_id, diagram, node_key, label, kind, file_count)
       VALUES ${tuples.join(',')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    return res.rowCount ?? 0;
  }

  private async insertEdges(
    client: PoolClient,
    orgId: string,
    auditId: string,
    diagram: string,
    chunk: DiagramSet['edges'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 10;
    const params: unknown[] = [];
    const tuples = chunk.map((e, row) => {
      const b = row * COLS;
      params.push(orgId, auditId, diagram, e.from, e.to, e.kind, e.evidence, e.file, e.line, e.note);
      return (
        `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,$${b + 6}::text,` +
        `$${b + 7}::text,$${b + 8}::text,$${b + 9}::int,$${b + 10}::text)`
      );
    });
    // No conflict target: the NULLS NOT DISTINCT dedupe index covers re-posts and duplicates inside one statement.
    const res = await client.query(
      `INSERT INTO architecture_edges (org_id, audit_id, diagram, from_key, to_key, kind, evidence, file_path, line, note)
       VALUES ${tuples.join(',')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    return res.rowCount ?? 0;
  }

  /** HttpExceptions pass through. A raw Postgres error (its message can quote row content) becomes a generic 500. */
  private mapError(err: unknown, logLine: string, publicMessage: string): unknown {
    if (!(err instanceof HttpException) && typeof (err as { code?: unknown }).code === 'string') {
      this.logger.error(`${logLine} sqlstate=${(err as { code: string }).code}`);
      return new InternalServerErrorException(publicMessage);
    }
    return err;
  }
}
