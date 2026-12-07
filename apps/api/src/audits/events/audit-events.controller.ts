import {
  Controller,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import IORedis from 'ioredis';
import type { AuditEvent } from '@audit/shared';
import { CurrentUser } from '../../auth/current-user.decorator';
import type { AuthUser } from '../../auth/auth.types';
import { SessionGuard } from '../../auth/session.guard';
import { RequirePermission } from '../../auth/permission-metadata';
import type { Env } from '../../config/env.schema';
import { DbService } from '../../db/db.service';
import {
  auditEventsChannel,
  SSE_KEEPALIVE_MS,
  SSE_MAX_CONNECTIONS_PER_USER,
  SSE_MAX_LIFETIME_MS,
  SSE_REPLAY_PAGE_SIZE,
  StoredAuditEventRow,
  TERMINAL_EVENT_TYPES,
} from './audit-events.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseAfter(header: string | undefined, query: string | undefined): number {
  const raw = header ?? query;
  if (raw === undefined || !/^\d{1,9}$/.test(raw)) return 0;
  return Number(raw);
}

/**
 * GET /v1/audits/:id/events - Server-Sent Events. Replays stored events after Last-Event-ID (or
 * ?after), then streams live. Notifications arrive over Redis pub/sub, but the database is the
 * source of truth: every wake-up re-reads rows with seq > last sent, so a missed or duplicated
 * notification can neither lose nor repeat an event.
 */
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('audits.read')
export class AuditEventsController implements OnModuleDestroy {
  private readonly logger = new Logger(AuditEventsController.name);
  private readonly connectionsByUser = new Map<string, number>();
  private readonly closers = new Set<() => void>();

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get('audits/:id/events')
  async stream(
    @Param('id') auditId: string,
    @Query('after') afterQuery: string | undefined,
    @Headers('last-event-id') lastEventId: string | undefined,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    if (!UUID_RE.test(auditId)) throw new NotFoundException('Audit not found');
    const tenant = { orgId: user.orgId, userId: user.userId };

    // RLS scopes this to the caller's org: a foreign audit looks identical to a missing one.
    const exists = await this.db.withTenant(tenant, async (c) => {
      const r = await c.query('SELECT 1 FROM audits WHERE id = $1', [auditId]);
      return (r.rowCount ?? 0) > 0;
    });
    if (!exists) throw new NotFoundException('Audit not found');

    const open = this.connectionsByUser.get(user.userId) ?? 0;
    if (open >= SSE_MAX_CONNECTIONS_PER_USER) {
      throw new HttpException('Too many open event streams', HttpStatus.TOO_MANY_REQUESTS);
    }
    this.connectionsByUser.set(user.userId, open + 1);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // stop nginx-style proxies from buffering the stream
    res.flushHeaders?.();

    let last = parseAfter(lastEventId, afterQuery);
    let closed = false;
    let draining = false;
    let rerun = false;
    let subscriber: IORedis | null = null;
    let keepalive: NodeJS.Timeout | null = null;
    let lifetime: NodeJS.Timeout | null = null;

    const finish = (): void => {
      if (closed) return;
      closed = true;
      if (keepalive) clearInterval(keepalive);
      if (lifetime) clearTimeout(lifetime);
      this.closers.delete(finish);
      const left = (this.connectionsByUser.get(user.userId) ?? 1) - 1;
      if (left <= 0) this.connectionsByUser.delete(user.userId);
      else this.connectionsByUser.set(user.userId, left);
      if (subscriber) {
        subscriber.disconnect();
        subscriber = null;
      }
      if (!res.writableEnded) res.end();
    };
    this.closers.add(finish);
    res.on('close', finish);

    // Reads and writes everything newer than `last`; coalesces concurrent wake-ups into one loop.
    const drain = async (): Promise<void> => {
      if (closed) return;
      if (draining) {
        rerun = true;
        return;
      }
      draining = true;
      try {
        do {
          rerun = false;
          for (;;) {
            const rows = await this.db.withTenant(tenant, async (c) => {
              const r = await c.query<StoredAuditEventRow>(
                `SELECT seq, type, payload, created_at FROM audit_events
                  WHERE audit_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
                [auditId, last, SSE_REPLAY_PAGE_SIZE],
              );
              return r.rows;
            });
            if (closed) return;
            for (const row of rows) {
              const event: AuditEvent = {
                seq: Number(row.seq),
                type: row.type,
                at: new Date(row.created_at).toISOString(),
                payload: row.payload ?? {},
              };
              res.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
              last = event.seq;
              if (TERMINAL_EVENT_TYPES.includes(event.type)) {
                finish(); // ends the response after the terminal frame has been written
                return;
              }
            }
            if (rows.length < SSE_REPLAY_PAGE_SIZE) break;
          }
        } while (rerun && !closed);
      } catch (err) {
        // Log server-side only; the client just sees the stream end and reconnects with Last-Event-ID.
        this.logger.warn(`SSE drain failed: ${(err as Error).message}`);
        finish();
      } finally {
        draining = false;
      }
    };

    try {
      // Subscribe BEFORE the replay so an event committed in between is caught by a later drain.
      subscriber = new IORedis(this.config.get('REDIS_URL', { infer: true }));
      subscriber.on('error', (err: Error) => this.logger.warn(`Redis subscriber error: ${err.message}`));
      subscriber.on('message', () => void drain());
      // After a reconnect, notifications may have been missed: re-read from the database.
      subscriber.on('ready', () => void drain());
      await subscriber.subscribe(auditEventsChannel(auditId));
    } catch (err) {
      this.logger.warn(`SSE subscribe failed: ${(err as Error).message}`);
      finish();
      return;
    }
    if (closed) return;

    keepalive = setInterval(() => {
      if (!closed) res.write(': keepalive\n\n');
    }, SSE_KEEPALIVE_MS);
    lifetime = setTimeout(finish, SSE_MAX_LIFETIME_MS);
    // The open socket keeps the server alive; these timers must not hold the process open.
    keepalive.unref();
    lifetime.unref();

    await drain();
  }

  /** Clean shutdown: end every open stream so the HTTP server can close. */
  onModuleDestroy(): void {
    for (const close of [...this.closers]) close();
  }
}
