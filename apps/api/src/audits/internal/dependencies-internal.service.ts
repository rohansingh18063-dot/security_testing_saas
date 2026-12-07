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
import { ArtifactRegisterRequestSchema, DependencyIngestRequestSchema } from '@audit/shared';
import type { ArtifactRegisterRequest, DependencyIngestRequest } from '@audit/shared';
import { DbService } from '../../db/db.service';
import { SYSTEM_USER_ID } from '../../ingest/ingest.service';
import { auditArtifactKey } from '../../storage/artifact-keys';

/** 8 bound parameters per package row; 500 rows = 4000 parameters (Postgres limit is 65535). */
const CHUNK_SIZE = 500;
const MODULE_ID = '05';

/**
 * Worker -> API ingestion of the Dependencies module's inventory, scan context and SBOM registration.
 * Privacy rule (same as FindingsInternalService): never log or echo package names, versions, paths or zod/Postgres
 * messages. Logs carry ids and counts only.
 */
@Injectable()
export class DependenciesInternalService {
  private readonly logger = new Logger(DependenciesInternalService.name);

  constructor(private readonly db: DbService) {}

  /** The controller has already verified that the token is bound to `auditId`. Returns rows actually inserted. */
  async ingestDependencies(orgId: string, auditId: string, rawBody: unknown): Promise<{ inserted: number }> {
    const parsed = DependencyIngestRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      // Paths and issue codes only: some zod messages echo the input.
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body: DependencyIngestRequest = parsed.data;

    try {
      const inserted = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId);

        // One scan context per audit; a re-post keeps the first one.
        await client.query(
          `INSERT INTO audit_dependency_scans
             (audit_id, org_id, scanner, scanner_version, db_updated_at, db_downloaded_at, db_version, ecosystems)
           VALUES ($1::uuid, $2::uuid, $3::text, $4::text, $5::timestamptz, $6::timestamptz, $7::int, $8::jsonb)
           ON CONFLICT (audit_id) DO NOTHING`,
          [
            auditId,
            orgId,
            body.scanner,
            body.scannerVersion,
            body.db.updatedAt,
            body.db.downloadedAt,
            body.db.version,
            JSON.stringify(body.ecosystems),
          ],
        );

        let total = 0;
        for (let i = 0; i < body.packages.length; i += CHUNK_SIZE) {
          total += await this.insertChunk(client, orgId, auditId, body.packages.slice(i, i + CHUNK_SIZE));
        }
        return total;
      });

      this.logger.log(
        `Dependencies ingested audit=${auditId} received=${body.packages.length} inserted=${inserted} ecosystems=${body.ecosystems.length}`,
      );
      return { inserted };
    } catch (err) {
      throw this.mapError(err, `Dependencies insert failed audit=${auditId}`, 'Could not store dependencies');
    }
  }

  /** Registers the SBOM the worker already uploaded. The key is recomputed here; the body's key must equal it. */
  async registerArtifact(orgId: string, auditId: string, rawBody: unknown): Promise<{ registered: true }> {
    const parsed = ArtifactRegisterRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body: ArtifactRegisterRequest = parsed.data;

    // The object key is never taken from the worker: only an exact match of the server-built key is accepted.
    const expectedKey = auditArtifactKey(orgId, auditId, 'sbom.cdx.json');
    if (body.objectKey !== expectedKey) {
      throw new BadRequestException({ code: 'bad_object_key', message: 'Object key does not match the audit' });
    }

    try {
      await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        await this.lockRunningModule(client, orgId, auditId);
        await client.query(
          `INSERT INTO audit_artifacts (org_id, audit_id, kind, object_key, size_bytes, sha256)
           VALUES ($1::uuid, $2::uuid, $3::text, $4::text, $5::bigint, decode($6::text, 'hex'))
           ON CONFLICT (audit_id, kind) DO NOTHING`,
          [orgId, auditId, body.kind, expectedKey, body.sizeBytes, body.sha256.toLowerCase()],
        );
      });
      this.logger.log(`Artifact registered audit=${auditId} kind=${body.kind} size=${body.sizeBytes}`);
      return { registered: true };
    } catch (err) {
      throw this.mapError(err, `Artifact insert failed audit=${auditId}`, 'Could not register artifact');
    }
  }

  /**
   * Lock order matches FindingsInternalService: audit row (shared), then module row. The module '05' row must be
   * 'running'; anything else is a 409 (late posts after a timeout are dropped by design).
   */
  private async lockRunningModule(client: PoolClient, orgId: string, auditId: string): Promise<void> {
    const audit = await client.query('SELECT 1 FROM audits WHERE id = $1 AND org_id = $2 FOR SHARE', [auditId, orgId]);
    if (audit.rowCount === 0) throw new NotFoundException('Audit not found');

    const mod = await client.query<{ status: string }>(
      `SELECT status FROM audit_modules
        WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 FOR UPDATE`,
      [auditId, MODULE_ID, orgId],
    );
    if (!mod.rows[0]) throw new ConflictException('Module is not part of this audit');
    if (mod.rows[0].status !== 'running') {
      throw new ConflictException(`Module is ${mod.rows[0].status}, not running`);
    }
  }

  private async insertChunk(
    client: PoolClient,
    orgId: string,
    auditId: string,
    chunk: DependencyIngestRequest['packages'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = 8;
    const params: unknown[] = [];
    const tuples = chunk.map((p, row) => {
      const b = row * COLS;
      params.push(orgId, auditId, p.ecosystem, p.name, p.version, p.relationship, p.licenses, p.file);
      // Explicit casts: node-pg sends untyped parameters.
      return (
        `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,` +
        `$${b + 6}::text,$${b + 7}::text[],$${b + 8}::text)`
      );
    });
    // No conflict target: unique (audit_id, ecosystem, name, version, file_path) makes a re-post a no-op and also
    // tolerates duplicates inside one statement.
    const res = await client.query(
      `INSERT INTO audit_dependencies (org_id, audit_id, ecosystem, name, version, relationship, licenses, file_path)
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
