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
import { ApiInventoryIngestRequestSchema, DbSchemaIngestRequestSchema } from '@audit/shared';
import type { ApiInventoryIngestRequest, DbSchemaIngestRequest } from '@audit/shared';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';

/** 9 bound parameters per endpoint row; 500 rows = 4500 parameters (Postgres limit is 65535). */
const ENDPOINT_CHUNK = 500;
/** 7 per entity row (columns jsonb can be large, so a smaller chunk) and 5 per relation row. */
const ENTITY_CHUNK = 100;
const RELATION_CHUNK = 500;

/**
 * Worker -> API ingestion of the API inventory (module 03) and the static DB schema (module 04).
 * Privacy rule (same as DependenciesInternalService): never log or echo route paths, table or column names, file
 * paths, or zod/Postgres messages (they can quote row content). Logs carry ids and counts only.
 * Idempotent: unique constraints of migration 0018 plus ON CONFLICT DO NOTHING make a re-post a no-op.
 */
@Injectable()
export class ApiInventoryInternalService {
  private readonly logger = new Logger(ApiInventoryInternalService.name);

  constructor(private readonly db: DbService) {}

  /** The controller has already verified that the token is bound to `auditId`. */
  async ingestApiInventory(
    orgId: string,
    auditId: string,
    rawBody: unknown,
  ): Promise<{ received: number; inserted: number }> {
    const body: ApiInventoryIngestRequest = this.parse(ApiInventoryIngestRequestSchema.safeParse(rawBody ?? {}));
    try {
      const inserted = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId, '03');
        let total = 0;
        for (let i = 0; i < body.endpoints.length; i += ENDPOINT_CHUNK) {
          total += await this.insertEndpoints(client, orgId, auditId, body.endpoints.slice(i, i + ENDPOINT_CHUNK));
        }
        return total;
      });
      this.logger.log(`API inventory ingested audit=${auditId} received=${body.endpoints.length} inserted=${inserted}`);
      return { received: body.endpoints.length, inserted };
    } catch (err) {
      throw this.mapError(err, `API inventory insert failed audit=${auditId}`, 'Could not store the API inventory');
    }
  }

  async ingestDbSchema(
    orgId: string,
    auditId: string,
    rawBody: unknown,
  ): Promise<{ entitiesInserted: number; relationsInserted: number }> {
    const body: DbSchemaIngestRequest = this.parse(DbSchemaIngestRequestSchema.safeParse(rawBody ?? {}));
    try {
      const res = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId, '04');
        let entities = 0;
        for (let i = 0; i < body.entities.length; i += ENTITY_CHUNK) {
          entities += await this.insertEntities(client, orgId, auditId, body.entities.slice(i, i + ENTITY_CHUNK));
        }
        let relations = 0;
        for (let i = 0; i < body.relations.length; i += RELATION_CHUNK) {
          relations += await this.insertRelations(client, orgId, auditId, body.relations.slice(i, i + RELATION_CHUNK));
        }
        return { entities, relations };
      });
      this.logger.log(
        `DB schema ingested audit=${auditId} entities=${body.entities.length}/${res.entities} relations=${body.relations.length}/${res.relations}`,
      );
      return { entitiesInserted: res.entities, relationsInserted: res.relations };
    } catch (err) {
      throw this.mapError(err, `DB schema insert failed audit=${auditId}`, 'Could not store the database schema');
    }
  }

  /** Issue codes and paths only: some zod messages echo the input. */
  private parse<T>(r: { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; code: string }[] } }): T {
    if (r.success) return r.data;
    const details = r.error.issues.map((i) => `${i.path.map(String).join('.') || 'body'}: ${i.code}`).join('; ');
    // Bounded: a 5000-element array with one bad field per element must not produce a huge message.
    throw new BadRequestException(`Invalid request: ${details.slice(0, 500)}`);
  }

  /**
   * Lock order matches FindingsInternalService: audit row (shared), then module row. The module row must be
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

  private async insertEndpoints(
    client: PoolClient,
    orgId: string,
    auditId: string,
    chunk: ApiInventoryIngestRequest['endpoints'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 9;
    const params: unknown[] = [];
    const tuples = chunk.map((e, row) => {
      const b = row * COLS;
      params.push(orgId, auditId, e.method, e.path, e.framework, e.file, e.line, e.auth, e.params);
      // Explicit casts: node-pg sends untyped parameters.
      return (
        `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,` +
        `$${b + 6}::text,$${b + 7}::int,$${b + 8}::text,$${b + 9}::text[])`
      );
    });
    // No conflict target: UNIQUE (audit_id, method, path, file_path, line) makes a re-post a no-op and also
    // tolerates duplicates inside one statement.
    const res = await client.query(
      `INSERT INTO api_endpoints (org_id, audit_id, method, path, framework, file_path, line, auth, params)
       VALUES ${tuples.join(',')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    return res.rowCount ?? 0;
  }

  private async insertEntities(
    client: PoolClient,
    orgId: string,
    auditId: string,
    chunk: DbSchemaIngestRequest['entities'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 7;
    const params: unknown[] = [];
    const tuples = chunk.map((e, row) => {
      const b = row * COLS;
      // columns are passed as one JSON text parameter and cast to jsonb (never interpolated into the SQL).
      params.push(orgId, auditId, e.name, e.kind, e.source, JSON.stringify(e.columns), e.file);
      return (
        `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,` +
        `$${b + 6}::jsonb,$${b + 7}::text)`
      );
    });
    const res = await client.query(
      `INSERT INTO db_entities (org_id, audit_id, name, kind, source, columns, file_path)
       VALUES ${tuples.join(',')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    return res.rowCount ?? 0;
  }

  private async insertRelations(
    client: PoolClient,
    orgId: string,
    auditId: string,
    chunk: DbSchemaIngestRequest['relations'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 5;
    const params: unknown[] = [];
    const tuples = chunk.map((r, row) => {
      const b = row * COLS;
      params.push(orgId, auditId, r.from, r.to, r.via);
      return `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text)`;
    });
    // db_relations_dedupe is a unique index with NULLS NOT DISTINCT, so ON CONFLICT DO NOTHING also covers via = NULL.
    const res = await client.query(
      `INSERT INTO db_relations (org_id, audit_id, from_name, to_name, via)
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
