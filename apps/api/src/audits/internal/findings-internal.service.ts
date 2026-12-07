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
import { FindingsIngestRequestSchema } from '@audit/shared';
import type { FindingsIngestRequest } from '@audit/shared';
import { DbService } from '../../db/db.service';
import { SYSTEM_USER_ID } from '../../ingest/ingest.service';

/** 21 bound parameters per row, so 500 rows = 10500 parameters (Postgres limit is 65535). */
const FINDING_COLS = 21;
const CHUNK_SIZE = 500;
const PG_CHECK_VIOLATION = '23514';

/** Fixed, value-free message. Never interpolate anything from the request into it. */
const UNMASKED_MESSAGE = 'Finding evidence is not masked';

const unmasked = (): BadRequestException =>
  new BadRequestException({ code: 'unmasked_evidence', message: UNMASKED_MESSAGE });

/**
 * Worker -> API ingestion of scanner findings. Privacy rule: this class must never log, echo or put into an
 * error anything taken from a finding. Logs carry counts and ids only; zod issue paths/messages and Postgres
 * error messages are NOT logged either (a check-violation message contains "Failing row contains (...)").
 */
@Injectable()
export class FindingsInternalService {
  private readonly logger = new Logger(FindingsInternalService.name);

  constructor(private readonly db: DbService) {}

  /**
   * The caller (controller) has already verified that the token is bound to `auditId`.
   * Returns the number of rows actually inserted (0 on an idempotent re-post).
   */
  async ingest(orgId: string, auditId: string, rawBody: unknown): Promise<{ inserted: number }> {
    const body = this.validate(rawBody);

    try {
      const inserted = await this.db.withTenant({ orgId, userId: SYSTEM_USER_ID }, async (client) => {
        // Lock order: audit row (shared) before module row. updateModule() locks audit then module as well, so
        // the two paths cannot deadlock. FOR SHARE lets concurrent ingests for one audit proceed together.
        const audit = await client.query('SELECT 1 FROM audits WHERE id = $1 AND org_id = $2 FOR SHARE', [
          auditId,
          orgId,
        ]);
        if (audit.rowCount === 0) throw new NotFoundException('Audit not found');

        const mod = await client.query<{ status: string }>(
          `SELECT status FROM audit_modules
            WHERE audit_id = $1 AND module_id = $2 AND org_id = $3 FOR UPDATE`,
          [auditId, body.moduleId, orgId],
        );
        if (!mod.rows[0]) throw new ConflictException('Module is not part of this audit');
        if (mod.rows[0].status !== 'running') {
          throw new ConflictException(`Module is ${mod.rows[0].status}, not running`);
        }

        let total = 0;
        for (let i = 0; i < body.findings.length; i += CHUNK_SIZE) {
          total += await this.insertChunk(client, orgId, auditId, body, body.findings.slice(i, i + CHUNK_SIZE));
        }
        return total;
      });

      this.logger.log(
        `Findings ingested audit=${auditId} module=${body.moduleId} received=${body.findings.length} inserted=${inserted}`,
      );
      return { inserted };
    } catch (err) {
      if ((err as { code?: string }).code === PG_CHECK_VIOLATION) {
        // Defence in depth: the DB CHECK (audit_findings_secret_masked) caught what validation did not.
        this.logger.warn(
          `Findings rejected by DB check audit=${auditId} module=${body.moduleId} received=${body.findings.length}`,
        );
        throw unmasked();
      }
      // Any other database error: its message can quote the failing row ("Failing row contains (...)").
      // Replace it with a generic error so the global exception filter never logs row content.
      if (!(err instanceof HttpException) && typeof (err as { code?: unknown }).code === 'string') {
        this.logger.error(
          `Findings insert failed audit=${auditId} module=${body.moduleId} sqlstate=${(err as { code: string }).code}`,
        );
        throw new InternalServerErrorException('Could not store findings');
      }
      throw err;
    }
  }

  /** Schema validation. Error text carries no submitted values (only a generic message or field paths). */
  private validate(rawBody: unknown): FindingsIngestRequest {
    const parsed = FindingsIngestRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      // The mask rules are superRefine checks, which zod reports with code 'custom'. Structural problems
      // (wrong type, unknown key, too many findings) use other codes.
      const maskViolation = parsed.error.issues.some((i) => i.code === 'custom');
      if (maskViolation) {
        this.logger.warn(`Findings rejected: mask validation failed issues=${parsed.error.issues.length}`);
        throw unmasked();
      }
      // Paths and issue codes only: some zod messages (invalid enum value, unrecognized keys) echo input.
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.code}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    const body = parsed.data;
    // Every finding must belong to the module the worker is reporting for (the lock/status check uses body.moduleId).
    if (body.findings.some((f) => f.moduleId !== body.moduleId)) {
      throw new BadRequestException('Invalid request: finding moduleId does not match body moduleId');
    }
    return body;
  }

  private async insertChunk(
    client: PoolClient,
    orgId: string,
    auditId: string,
    body: FindingsIngestRequest,
    chunk: FindingsIngestRequest['findings'],
  ): Promise<number> {
    if (chunk.length === 0) return 0;
    const COLS = FINDING_COLS;
    const params: unknown[] = [];
    const tuples = chunk.map((f, row) => {
      const b = row * COLS;
      params.push(
        orgId,
        auditId,
        body.moduleId,
        body.scanner,
        body.scannerVersion,
        f.ruleId,
        f.title,
        f.description ?? null,
        f.severity,
        f.confidence,
        f.file ?? null,
        f.line ?? null,
        f.endLine ?? null,
        f.cwe ?? [],
        f.evidence?.snippet ?? null,
        // Module 05 package context (migration 0009). Null/empty for every other module. Mask rules are enforced
        // by the shared schema (module '06' only) and the DB CHECK from 0008; module 05 never carries evidence.
        f.package?.ecosystem ?? null,
        f.package?.name ?? null,
        f.package?.installedVersion ?? null,
        f.package?.fixedVersion ?? null,
        f.package?.advisoryIds ?? [],
        f.package?.cvssScore ?? null,
      );
      // Explicit casts: node-pg sends untyped parameters and Postgres cannot always infer them (NULLs, arrays).
      return (
        `($${b + 1}::uuid,$${b + 2}::uuid,$${b + 3}::text,$${b + 4}::text,$${b + 5}::text,$${b + 6}::text,` +
        `$${b + 7}::text,$${b + 8}::text,$${b + 9}::text,$${b + 10}::text,$${b + 11}::text,$${b + 12}::int,` +
        `$${b + 13}::int,$${b + 14}::text[],$${b + 15}::text,$${b + 16}::text,$${b + 17}::text,` +
        `$${b + 18}::text,$${b + 19}::text,$${b + 20}::text[],$${b + 21}::numeric)`
      );
    });
    // No conflict target: the unique dedupe index (migration 0009 adds package_name and installed_version to the
    // 0008 key) makes a re-post a no-op, and DO NOTHING also tolerates duplicates inside one statement.
    const res = await client.query(
      `INSERT INTO audit_findings
         (org_id, audit_id, module_id, scanner, scanner_version, rule_id, title, description,
          severity, confidence, file_path, line, end_line, cwe, evidence_masked,
          package_ecosystem, package_name, installed_version, fixed_version, advisory_ids, cvss_score)
       VALUES ${tuples.join(',')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    return res.rowCount ?? 0;
  }
}
