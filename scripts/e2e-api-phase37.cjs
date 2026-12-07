#!/usr/bin/env node
// Test-only API launcher for scripts/e2e-smoke-phase37.mjs. It boots the REAL compiled AppModule (apps/api/dist) with
// exactly four network seams replaced, because the production clients refuse loopback and fixed ports on purpose:
//   SSO_HTTP_CLIENT       https://idp.e2e.test/... is forwarded to the local fake OIDC server (the issuer URL still has to pass
//                         the real assertSafeIdpUrl at save time; only the socket is redirected)
//   DNS_RESOLVER          (notifications) maps names from .cache/p37/dns.json; unknown names do not resolve
//   WEBHOOK_HTTP_CLIENT   runs the REAL vetWebhookTarget (SSRF rules, with the stub resolver), then POSTs the same headers and
//                         body to the local receiver instead of opening TLS to the vetted IP
//   DNS_PORT / HTTP_FETCH_PORT (live targets) answer from the same json file (TXT records and the well-known file)
// Everything else (guards, DB, RLS, queues, services) is the production code. main.ts bootstrap is mirrored below.
// It also opens a loopback control port (E2E_CONTROL_PORT) with POST /rotate-keys and POST /monitoring-tick.
// Usage: node scripts/e2e-api-phase37.cjs   (env: API_PORT, E2E_CONTROL_PORT, SSO_FAKE_ORIGIN, WEBHOOK_RECEIVER_ORIGIN, E2E_DNS_FILE)
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const apiDir = path.join(ROOT, 'apps', 'api');
const req = createRequire(path.join(apiDir, 'package.json'));
const dist = (p) => require(path.join(apiDir, 'dist', p));
req('reflect-metadata');

const DNS_FILE = process.env.E2E_DNS_FILE || path.join(ROOT, '.cache', 'p37', 'dns.json');
const readDns = () => {
  try {
    return JSON.parse(fs.readFileSync(DNS_FILE, 'utf8'));
  } catch {
    return { hosts: {}, txt: {}, files: {} };
  }
};
const SSO_FAKE = (process.env.SSO_FAKE_ORIGIN || 'http://127.0.0.1:4530').replace(/\/+$/, '');
const RECEIVER = (process.env.WEBHOOK_RECEIVER_ORIGIN || 'http://127.0.0.1:4540').replace(/\/+$/, '');

async function main() {
  const { Test } = req('@nestjs/testing');
  const express = req('express');
  const helmet = req('helmet');
  const { SwaggerModule } = req('@nestjs/swagger');
  void SwaggerModule;
  const { AppModule } = dist('app.module.js');
  const { validateEnv } = dist('config/env.schema.js');
  const { SSO_HTTP_CLIENT } = dist('sso/http-client.js');
  const ssrf = dist('notifications/ssrf-guard.js');
  const { WEBHOOK_HTTP_CLIENT } = dist('notifications/webhook-http.client.js');
  const live = dist('live-targets/live-targets.config.js');
  const { KeyRotationService } = dist('crypto-keys/key-rotation.service.js');
  const { MonitoringSchedulerService } = dist('monitoring/monitoring-scheduler.service.js');

  const env = validateEnv(process.env);

  const ssoClient = {
    async request(r) {
      const u = new URL(r.url);
      if (u.hostname !== 'idp.e2e.test') throw new Error('blocked_address');
      const res = await fetch(`${SSO_FAKE}${u.pathname}${u.search}`, {
        method: r.method,
        headers: { ...(r.headers || {}), 'x-e2e-original-host': u.host },
        body: r.body,
        redirect: 'manual',
      });
      return { status: res.status, body: await res.text() };
    },
  };
  const resolver = async (host) => {
    const list = readDns().hosts[host.toLowerCase()];
    if (!list || !list.length) throw new Error('ENOTFOUND');
    return list.map((a) => ({ address: a, family: a.includes(':') ? 6 : 4 }));
  };
  const webhookClient = {
    async post(r) {
      try {
        await ssrf.vetWebhookTarget(r.url, resolver);
      } catch (e) {
        if (e && e.name === 'BlockedTargetError') return { kind: 'blocked' };
        return { kind: 'network' };
      }
      try {
        const res = await fetch(`${RECEIVER}${new URL(r.url).pathname}`, { method: 'POST', headers: r.headers, body: r.body, redirect: 'manual', signal: AbortSignal.timeout(r.timeoutMs) });
        await res.arrayBuffer();
        return { kind: 'response', status: res.status };
      } catch {
        return { kind: 'network' };
      }
    },
  };
  const dnsPort = {
    async resolveAddresses(host) {
      const list = readDns().hosts[host.toLowerCase()];
      if (!list || !list.length) throw new Error('ENOTFOUND');
      return list.map((a) => ({ address: a, family: a.includes(':') ? 6 : 4 }));
    },
    async resolveTxt(name) {
      return readDns().txt[name.toLowerCase()] || [];
    },
  };
  const fetchPort = {
    async getOnce(r) {
      const key = `${r.origin.host}:${r.path}`.toLowerCase();
      const body = readDns().files[key];
      if (body === undefined) return { status: 404, body: '', truncated: false };
      return { status: 200, body: String(body).slice(0, r.maxBodyBytes), truncated: false };
    },
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SSO_HTTP_CLIENT)
    .useValue(ssoClient)
    .overrideProvider(ssrf.DNS_RESOLVER)
    .useValue(resolver)
    .overrideProvider(WEBHOOK_HTTP_CLIENT)
    .useValue(webhookClient)
    .overrideProvider(live.DNS_PORT)
    .useValue(dnsPort)
    .overrideProvider(live.HTTP_FETCH_PORT)
    .useValue(fetchPort)
    .compile();

  const app = moduleRef.createNestApplication();
  const tp = env.TRUST_PROXY;
  app.set('trust proxy', tp === 'true' ? true : tp === 'false' ? false : Number(tp));
  app.enableShutdownHooks();
  app.use(helmet());
  app.disable('x-powered-by');
  app.enableCors({ origin: env.WEB_ORIGIN, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Accept', 'x-csrf-token', 'x-request-id'], exposedHeaders: ['x-request-id'], maxAge: 600 });
  for (const [p, l] of [
    ['/v1/internal/audits/:id/findings', '5mb'],
    ['/v1/internal/audits/:id/dependencies', '15mb'],
    ['/v1/internal/audits/:id/architecture', '10mb'],
    ['/v1/internal/audits/:id/quality', '10mb'],
    ['/v1/internal/audits/:id/api-inventory', '20mb'],
    ['/v1/internal/audits/:id/db-schema', '20mb'],
    ['/v1/internal/ingest/result', '15mb'],
    ['/v1/internal/github/ingest-result', '15mb'],
    ['/v1/internal/audits/:id/advisory', '6mb'],
  ]) app.use(p, express.json({ limit: l }));
  app.use('/v1/webhooks/github', express.raw({ type: '*/*', limit: '1mb' }));
  app.use('/v1/webhooks/billing', express.raw({ type: '*/*', limit: '1mb' }));
  app.useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix('v1');
  await app.listen(env.API_PORT, '0.0.0.0');

  const control = http.createServer(async (rq, rs) => {
    const send = (s, o) => {
      rs.writeHead(s, { 'content-type': 'application/json' });
      rs.end(JSON.stringify(o));
    };
    try {
      if (rq.method === 'POST' && rq.url === '/rotate-keys') {
        const svc = app.get(KeyRotationService, { strict: false });
        return send(200, { result: (await svc.runOnce()) ?? null });
      }
      if (rq.method === 'POST' && rq.url === '/monitoring-tick') {
        const svc = app.get(MonitoringSchedulerService, { strict: false });
        return send(200, { claimed: await svc.tick(new Date()) });
      }
      return send(404, {});
    } catch (e) {
      return send(500, { error: String((e && e.message) || e) });
    }
  });
  control.listen(Number(process.env.E2E_CONTROL_PORT || 4599), '127.0.0.1');
  console.log(`e2e api (phase 3-7 seams) listening on ${env.API_PORT}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
