import { Controller, Get, Header } from '@nestjs/common';
import type { PublicStatusDto } from '@audit/shared';
import { StatusService } from './status.service';

/**
 * PUBLIC, unauthenticated, read-only. No SessionGuard and no CSRF concern (GET). Returns only the status data
 * of 0034 (components and posted incidents): never tenant data, never anything keyed by the caller.
 * The short public cache lets a CDN absorb load. Rate limiting for this route is an integrator item (see note).
 * Route: GET /v1/public/status (main.ts sets the 'v1' prefix).
 */
@Controller('public/status')
export class StatusPublicController {
  constructor(private readonly status: StatusService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=15, stale-while-revalidate=30')
  get(): Promise<PublicStatusDto> {
    return this.status.getPublicStatus();
  }
}
