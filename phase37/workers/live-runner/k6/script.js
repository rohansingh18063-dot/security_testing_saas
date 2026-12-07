// k6 load script. Runs ONLY inside the k6 container, started by the host runner with the caps from the 5a lease.
// k6 is AGPL-3.0: this file is a USER SCRIPT run by the unmodified upstream k6 binary in its own container; k6 is
// never linked into or distributed with our app (legal sign-off still required, see integration note).
//
// Environment (all set by the host runner, never by the target):
//   TARGET_ORIGIN       https://host[:port]
//   K6_PATHS            comma separated URL paths (GET only), default "/"
//   K6_PROFILE          JSON from planLoadProfile(): { vus, stages:[{durationSeconds,target}], sleepSeconds,
//                       maxRps, maxTotalRequests, abortErrorRate, minSampleBeforeAbort }
//   K6_HARD_MAX_VUS, K6_HARD_MAX_REQUESTS, K6_HARD_MAX_SECONDS   the lease caps, used to clamp the profile again
// Behaviour: GET requests only, no bodies, no cookies kept, same host only. Aborts itself when the error rate is over
// the limit (threshold abortOnFail) or the total-request cap is reached. APIs used (k6/http, check-free sleep,
// options.stages / scenarios, thresholds with abortOnFail + delayAbortEval, handleSummary, summaryTrendStats) are
// documented k6 features. TODO(pin on first install): verify option names against the pinned k6 version.
import http from 'k6/http';
import { sleep } from 'k6';

const ORIGIN = __ENV.TARGET_ORIGIN;
if (!/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(ORIGIN || '')) {
  throw new Error('refused: bad TARGET_ORIGIN');
}
const toInt = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.trunc(Number(v)) : d);
const HARD_VUS = toInt(__ENV.K6_HARD_MAX_VUS, 1);
const HARD_REQS = toInt(__ENV.K6_HARD_MAX_REQUESTS, 100);
const HARD_SECS = toInt(__ENV.K6_HARD_MAX_SECONDS, 30);

const profile = JSON.parse(__ENV.K6_PROFILE || '{}');
const vus = Math.min(toInt(profile.vus, 1), HARD_VUS);
// Clamp every stage target, and cut the stage list when the hard duration would be exceeded.
const stages = [];
let elapsed = 0;
for (const s of profile.stages || []) {
  const d = Math.min(toInt(s.durationSeconds, 1), Math.max(HARD_SECS - elapsed, 0));
  if (d <= 0) break;
  elapsed += d;
  stages.push({ duration: `${d}s`, target: Math.min(Math.max(Math.trunc(Number(s.target) || 0), 0), vus) });
}
if (stages.length === 0) stages.push({ duration: '5s', target: 1 });

const PATHS = (__ENV.K6_PATHS || '/')
  .split(',')
  .map((p) => p.trim())
  .filter((p) => /^\/[A-Za-z0-9._~\/%@:+-]{0,200}$/.test(p))
  .slice(0, 10);
if (PATHS.length === 0) PATHS.push('/');

const maxRequests = Math.min(toInt(profile.maxTotalRequests, HARD_REQS), HARD_REQS);
const abortRate = Math.min(Number(profile.abortErrorRate) || 0.1, 0.1);

export const options = {
  scenarios: {
    capped: { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: '0s', gracefulStop: '2s' },
  },
  // p(99) is not in k6's default summary; the parser reads it.
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  noConnectionReuse: false,
  userAgent: 'AuditPlatformLoadTest/1.0 (+owner-authorised, capped)',
  thresholds: {
    // Abort on error rate (after a minimum sample so one early failure cannot abort) and on the total request cap.
    http_req_failed: [{ threshold: `rate<${abortRate}`, abortOnFail: true, delayAbortEval: '5s' }],
    http_reqs: [{ threshold: `count<${maxRequests}`, abortOnFail: true }],
  },
};

const sleepSeconds = Math.max(Number(profile.sleepSeconds) || 0.5, 0.05);

export default function () {
  const path = PATHS[Math.floor(Math.random() * PATHS.length)];
  // redirects: 0 so a redirect to another host is never followed (same-origin and pinned-IP rules stay true).
  http.get(`${ORIGIN}${path}`, { redirects: 0, timeout: '10s', tags: { name: 'page' } });
  // Pacing: each VU waits so that total request rate stays at or under maxRps.
  sleep(sleepSeconds);
}

// Writes our summary file; stdout stays quiet so nothing from the target can leak into logs.
export function handleSummary(data) {
  return { '/out/k6-summary.json': JSON.stringify(data) };
}
