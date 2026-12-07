import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { validateEnv } from './config/env.schema';

async function bootstrap(): Promise<void> {
  // Fail fast before the app is created (the config module validates again on DI).
  const env = validateEnv(process.env);

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // "trust proxy": 'true' | 'false' | hop count, so req.ip / protocol are right behind a load balancer.
  const tp = env.TRUST_PROXY;
  app.set('trust proxy', tp === 'true' ? true : tp === 'false' ? false : Number(tp));

  app.enableShutdownHooks(); // run OnApplicationShutdown (closes Redis/DB connections) on SIGTERM/SIGINT

  app.use(helmet()); // secure default headers
  app.disable('x-powered-by');

  // CORS: exactly one origin (the web app), credentials on for the session cookie.
  app.enableCors({
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Accept', 'x-csrf-token', 'x-request-id'],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  });

  // The findings ingest route takes up to 5000 findings, so it gets a 5 MB JSON limit.
  // This must be registered BEFORE the global parser: body-parser skips a request whose body
  // was already parsed, so the 1 MB parser below never sees (or rejects) this route.
  // The path includes the global prefix because app.use() runs before setGlobalPrefix applies.
  app.use('/v1/internal/audits/:id/findings', express.json({ limit: '5mb' }));
  // The dependency inventory ingest (module 05) takes up to 20000 packages, so it gets 15 MB.
  // Same ordering rule as above: before the global parser.
  app.use('/v1/internal/audits/:id/dependencies', express.json({ limit: '15mb' }));

  // Phase 2 worker ingest routes. Same ordering rule: each must be registered BEFORE the global parser.
  // Architecture (module 10) and code quality (module 09): up to 3 diagrams / the metrics document per request.
  app.use('/v1/internal/audits/:id/architecture', express.json({ limit: '10mb' }));
  app.use('/v1/internal/audits/:id/quality', express.json({ limit: '10mb' }));
  // API inventory (module 03) and DB schema (module 04) documents.
  app.use('/v1/internal/audits/:id/api-inventory', express.json({ limit: '20mb' }));
  app.use('/v1/internal/audits/:id/db-schema', express.json({ limit: '20mb' }));
  // Snapshot results carry the per-file manifest (up to 20000 files with sha256, a few MB). Without this the 1 MB
  // parser would answer 413 and no snapshot manifest (hence no diff) could ever be stored.
  app.use('/v1/internal/ingest/result', express.json({ limit: '15mb' }));
  app.use('/v1/internal/github/ingest-result', express.json({ limit: '15mb' }));
  // GitHub signs the exact bytes, so the webhook must see the raw Buffer, not parsed JSON. Registered before the
  // global JSON parser (body-parser skips a request that already has a body). Without it the route fails closed.
  app.use('/v1/webhooks/github', express.raw({ type: '*/*', limit: '1mb' }));

  // Phase 3-7. Same ordering rule: both must be registered BEFORE the global parser.
  // Advisory module results (14, 17, 18, 21; 6a): up to 6 MiB (ADVISORY_MAX_BODY_BYTES in the advisory module).
  app.use('/v1/internal/audits/:id/advisory', express.json({ limit: '6mb' }));
  // The payment provider signs the exact bytes, so the billing webhook must see the raw Buffer (7c). Without it the route
  // fails closed. The route answers 404 while FEATURE_BILLING_ENABLED is off or Stripe is not configured.
  app.use('/v1/webhooks/billing', express.raw({ type: '*/*', limit: '1mb' }));

  // 1 MB JSON limit for everything else (uploads use a dedicated route, not this parser).
  app.useBodyParser('json', { limit: '1mb' });

  app.setGlobalPrefix('v1');
  // The global exception filter is registered via APP_FILTER in AppModule (so it gets DI).

  if (env.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Audit Platform API').setVersion('0.0.0').build(),
    );
    SwaggerModule.setup('docs', app, doc); // served at /docs, outside the /v1 prefix
  }

  await app.listen(env.API_PORT, '0.0.0.0');
}

void bootstrap();
