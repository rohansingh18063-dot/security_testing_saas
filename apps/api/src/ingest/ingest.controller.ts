import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { INGEST_TOKEN_HEADER, IngestResultRequestSchema } from './ingest.dto';
import { IngestService } from './ingest.service';
import { InvalidJobTokenError, verifyJobToken } from './job-token';

/**
 * INTERNAL route: called only by the ingest worker. It must only be reachable from the worker network;
 * block /v1/internal/* at the reverse proxy for public traffic. The job token is defence in depth, not a
 * substitute for network isolation.
 *
 * No SessionGuard here (no user session): authentication is the signed x-ingest-token. CSRF does not
 * apply because no cookie is involved, hence @SkipCsrf.
 */
// main.ts sets the global prefix 'v1', so the full path is /v1/internal/ingest/result.
@Controller('internal/ingest')
@SkipCsrf()
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  @Post('result')
  @HttpCode(204)
  async result(@Headers(INGEST_TOKEN_HEADER) tokenHeader: string | undefined, @Body() body: unknown): Promise<void> {
    // Authenticate before looking at the body so unauthenticated callers learn nothing about validation.
    let token;
    try {
      token = verifyJobToken(typeof tokenHeader === 'string' ? tokenHeader : '');
    } catch (err) {
      if (err instanceof InvalidJobTokenError) throw new UnauthorizedException('Invalid or expired job token');
      throw err; // e.g. missing INGEST_JOB_SECRET: a server fault, not a client one
    }

    const parsed = IngestResultRequestSchema.safeParse(body);
    if (!parsed.success) {
      // Field paths and messages only, never submitted values.
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    // A token minted for one upload must not report on another.
    if (parsed.data.uploadId !== token.uploadId) throw new ForbiddenException('Token does not match upload');

    await this.ingest.recordResult(token, parsed.data);
  }
}
