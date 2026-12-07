# D-2026-13: Live progress over Server-Sent Events

Status: Proposed - owner to confirm

```
Decision ID: D-2026-13
Date: 2026-11-30
Decision:
  1. Audit progress streams to the browser with Server-Sent Events: GET /v1/audits/:id/events,
     session-authenticated, Content-Type text/event-stream, Cache-Control no-cache,
     X-Accel-Buffering no. Each frame is "id: <seq>\nevent: <type>\ndata: <json>\n\n". The browser
     uses EventSource with withCredentials true.
  2. Every event is stored first, in the append-only audit_events table (unique per audit and seq),
     inside the same transaction as the state change. seq is max(seq)+1 for the audit, taken with
     SELECT ... FOR UPDATE on the audits row so two writers cannot collide.
  3. After the transaction commits, the API publishes (audit id, seq) on Redis channel
     audit-events:<auditId>. Subscribers load the row from Postgres through withTenant and write
     the frame. A message published before commit could point at a row the reader cannot see yet,
     so notify only runs after commit. Redis is a wake-up signal, not the source of truth.
  4. Replay: on connect the server first sends stored events with seq above Last-Event-ID (or the
     ?after=seq query), then switches to live. A client that reconnects after a drop therefore
     misses nothing. A comment line is sent every 15 s as a heartbeat to keep proxies open. The
     stream closes after a terminal audit event (audit.completed, audit.failed, audit.cancelled).
  5. Connection caps: a limit on open streams per user and per audit, enforced in process. Over the
     cap the server answers 429 and the client falls back to polling.
  6. Polling fallback: if EventSource errors repeatedly or the cap is hit, the web app polls
     GET /v1/audits/:id every few seconds until the audit is terminal. GET /v1/audits/:id is the
     authoritative state; events are a faster view of it.
  7. Event payloads carry ids, statuses and reason codes only. No file content, no secrets.
Options considered:
  - A. SSE with Postgres events and Redis wake-up (chosen): one-way data, works over plain HTTP
    through proxies, built-in reconnect with Last-Event-ID, no extra protocol in Nest.
  - B. WebSocket: two-way, which this feature does not need; needs sticky sessions or a gateway,
    and its own auth handshake. Rejected for now. Revisit for interactive features (chat remediation).
  - C. Polling only: simplest and robust, but slow-feeling progress and constant load. Kept as the
    fallback, not the primary path.
  - D. Redis pub/sub only, no table: a disconnected client loses events and the history is gone.
    Rejected.
  - E. Postgres LISTEN/NOTIFY: ties streams to dedicated DB connections, which fights the pool and
    RLS session settings. Rejected.
Evidence (links to docs/spikes/reports):
  - docs/04 (progress and events), docs/07 (API), docs/09 section 4.3, docs/14 Sprint 3
  - apps/api/src/audits/events, apps/web/src/lib/audits-api.ts
  - Nothing run yet (docs/sprint-3-status.md). Behaviour behind real proxies is untested.
Decided by: (pending owner confirmation)
Consequences / docs to update:
  - The reverse proxy must not buffer or time out idle streams under about 30 s; the heartbeat is
    15 s. Verify at deploy time.
  - Browsers allow few HTTP/1.1 connections per origin (about 6); many open audits in tabs can
    starve normal requests. HTTP/2 removes most of that.
  - Caps are per API process. With several instances the effective cap is multiplied; a shared
    counter in Redis is future work.
  - EventSource cannot set headers, so authentication is by cookie only; CORS must allow credentials.
  - audit_events grows without bound; retention comes with Sprint 11.
Review date: 2027-01-15
```
