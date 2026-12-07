import { Controller, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { GithubConfiguredGuard } from './github-configured.guard';
import { GithubWebhookService } from './webhook.service';
import type { WebhookOutcome } from './webhook.service';

/**
 * Public webhook receiver: POST /v1/webhooks/github.
 *
 * Authentication is the HMAC signature only (no session, so no SessionGuard; @SkipCsrf because no cookie is
 * involved). The signature covers the RAW bytes, so main.ts MUST register
 *
 *     app.use('/v1/webhooks/github', express.raw({ type: '*\/*', limit: '1mb' }));
 *
 * BEFORE app.useBodyParser('json', ...) (same ordering rule as the 5mb/15mb json routes already in main.ts:
 * body-parser skips a request whose body was already read). Then req.body is a Buffer here. If it is not a Buffer
 * the service answers 500 and processes nothing. 1 MB: GitHub's documented payload cap is 25 MB, but the events we
 * handle (push, installation) are far smaller; a larger delivery is rejected by the parser with 413 (accepted loss).
 *
 * 202 = accepted. GitHub expects a quick 2xx; all work here is a few indexed queries and queue adds.
 */
// main.ts sets the global prefix 'v1'.
@Controller('webhooks/github')
@SkipCsrf()
@UseGuards(GithubConfiguredGuard)
export class GithubWebhookController {
  constructor(private readonly webhook: GithubWebhookService) {}

  @Post()
  @HttpCode(202)
  receive(
    @Req() req: Request,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-delivery') delivery: string | undefined,
    @Headers('x-github-event') event: string | undefined,
  ): Promise<WebhookOutcome> {
    return this.webhook.handle(req.body as unknown, { signature, delivery, event });
  }
}
