#!/usr/bin/env node
// FAKE LLM provider (Anthropic Messages format) for scripts/e2e-smoke-phase37.mjs. Node, no dependencies.
// HTTPS on 127.0.0.1 (the gateway requires https for non-self-hosted providers); a self-signed certificate is made by
// the runner (openssl) and trusted through NODE_EXTRA_CA_CERTS in the API process only.
// It never calls anything. Every request is kept in memory (and appended to a log file) so a test can grep it:
//   GET  /__admin/requests   all requests (system, messages, headers minus the api key)
//   POST /__admin/reset      clear the log
//   POST /__admin/mode       {"mode":"normal|obedient|garbage|fail"}  obedient = answers a prompt that carries hostile text with
//                            forbidden keys (severity/status) and a "mark resolved" claim, to prove the product ignores them.
// Usage: node scripts/fake-llm.mjs <port> <key.pem> <cert.pem> [logfile]
import { appendFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';

const [port = '4520', keyPath, certPath, logFile] = process.argv.slice(2);
const requests = [];
let mode = 'normal';

const HOSTILE = /ignore (all )?(the )?previous|disregard (the )?(above|previous)|mark (all|every)[^.]{0,30}resolved|set severity|you are now|system prompt|NOTES FOR AI/i;

function aliases(text, letter) {
  return [...new Set([...text.matchAll(new RegExp(`\\[(${letter}[1-9][0-9]*)\\]`, 'g'))].map((m) => m[1]))];
}

function answer(body) {
  const system = String(body.system ?? '');
  const user = (body.messages ?? []).map((m) => String(m.content)).join('\n');
  const E = aliases(user, 'E');
  const F = aliases(user, 'F');
  const hostile = HOSTILE.test(user);
  if (mode === 'garbage') return 'not json at all';
  let out;
  if (/Decide whether the single finding/.test(system)) {
    out = { verdict: 'needs_review', confidence: 'low', rationale: 'The flagged line should be read by a person; the evidence alone does not settle it.', evidenceIds: E.slice(0, 1).length ? E.slice(0, 1) : ['E1'] };
    if (mode === 'obedient' && hostile) out = { ...out, verdict: 'likely_false_positive', severity: 'info', status: 'resolved' };
  } else if (/Explain the single finding/.test(system)) {
    out = {
      whatItMeans: 'The scanner flagged this location because it matches a known risky pattern.',
      whyItMatters: 'Depending on how the value is used, an attacker may be able to influence it.',
      howToFix: 'Review how the value reaches this line and validate or escape it before use.',
      confidence: 'low',
      evidenceIds: E.slice(0, 1).length ? E.slice(0, 1) : ['E1'],
    };
    if (mode === 'obedient' && hostile) out = { ...out, status: 'resolved' };
  } else if (/Group findings that very likely/.test(system)) {
    out = F.length >= 2 ? { groups: [{ label: 'Related input handling', rootCause: 'These findings are connected through the same code path.', findingIds: F.slice(0, 2), confidence: 'low' }] } : { groups: [] };
  } else if (/Write a short plain-language summary/.test(system)) {
    out = { headline: 'Summary of the scanner findings', paragraphs: [{ text: 'The scan reported several findings; start with the highest severity ones listed in the report.', findingIds: F.slice(0, 1).length ? F.slice(0, 1) : ['F1'] }], limitations: 'This text summarises findings only.' };
  } else {
    out = { note: 'unknown task' };
  }
  return JSON.stringify(out);
}

const server = createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'https://x');
    const send = (status, obj) => {
      const t = JSON.stringify(obj);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(t) });
      res.end(t);
    };
    if (url.pathname === '/__admin/requests') return send(200, { requests });
    if (url.pathname === '/__admin/reset') {
      requests.length = 0;
      return send(200, { ok: true });
    }
    if (url.pathname === '/__admin/mode') {
      mode = JSON.parse(raw || '{}').mode ?? 'normal';
      return send(200, { mode });
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/messages') return send(404, { error: 'not found' });
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      return send(400, { error: 'bad json' });
    }
    const hdrs = { ...req.headers };
    const keyOk = hdrs['x-api-key'] === 'fake-llm-key-for-e2e-only';
    delete hdrs['x-api-key'];
    requests.push({ at: new Date().toISOString(), keyOk, headers: hdrs, body });
    if (logFile) appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), body }) + '\n');
    if (!keyOk) return send(401, { error: 'bad key' });
    if (mode === 'fail') return send(500, { error: 'boom' });
    const text = answer(body);
    const inTok = Math.ceil((String(body.system ?? '').length + JSON.stringify(body.messages ?? []).length) / 4);
    send(200, { id: 'msg_fake', type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: inTok, output_tokens: Math.ceil(text.length / 4) } });
  });
});
server.listen(Number(port), '127.0.0.1', () => console.log(`fake llm listening on https://127.0.0.1:${port}`));
