"use client";

import {
  AUDIT_EVENT_TYPES,
  TERMINAL_AUDIT_EVENT_TYPES,
  isTerminalAudit,
  type AuditDto,
  type AuditEvent,
  type AuditListResponse,
} from "@audit/shared";
import { apiFetch } from "./api-client";
import { ensureCsrf } from "./auth-api";

// Same base as api-client.ts (includes the /v1 prefix); EventSource cannot use apiFetch.
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

export const AUDITS_QUERY_KEY = ["audits"] as const;
export const auditQueryKey = (id: string) => ["audits", id] as const;

export function getAudit(id: string, signal?: AbortSignal): Promise<AuditDto> {
  return apiFetch<AuditDto>(`/audits/${encodeURIComponent(id)}`, { signal });
}

export function listAudits(projectId?: string, signal?: AbortSignal): Promise<AuditListResponse> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiFetch<AuditListResponse>(`/audits${qs}`, { signal });
}

/** Idempotent on the server; sends the CSRF header via the shared helper. */
export async function cancelAudit(id: string): Promise<void> {
  await ensureCsrf();
  await apiFetch<unknown>(`/audits/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}

export interface AuditEventHandlers {
  onEvent: (event: AuditEvent) => void;
  onOpen?: () => void;
  onError?: (error: Event | Error) => void;
  /** Called with a fresh audit snapshot while in polling fallback mode. */
  onPoll?: (audit: AuditDto) => void;
}

const POLL_INTERVAL_MS = 3000;
const RECONNECT_DELAY_MS = 1500;
/** Consecutive connection failures (no successful open in between) before polling. */
const MAX_STREAM_FAILURES = 3;

/**
 * Subscribes to GET /audits/:id/events. Reconnects by hand with ?after=<last seq> (so the
 * server replays exactly what we missed), closes after a terminal audit event, and falls
 * back to polling getAudit every 3 s when the stream keeps failing. Returns a close function.
 */
export function openAuditEvents(auditId: string, handlers: AuditEventHandlers): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let lastSeq = 0;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    closed = true;
    if (timer) clearTimeout(timer);
    timer = null;
    source?.close();
    source = null;
  };

  const poll = async () => {
    if (closed) return;
    try {
      const audit = await getAudit(auditId);
      if (closed) return;
      handlers.onPoll?.(audit);
      if (isTerminalAudit(audit.status)) {
        stop();
        return;
      }
    } catch (err) {
      handlers.onError?.(err instanceof Error ? err : new Error("poll failed"));
    }
    if (!closed) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
  };

  const connect = () => {
    if (closed) return;
    const url = `${BASE_URL}/audits/${encodeURIComponent(auditId)}/events?after=${lastSeq}`;
    const es = new EventSource(url, { withCredentials: true });
    source = es;

    es.onopen = () => {
      failures = 0;
      handlers.onOpen?.();
    };

    const onMessage = (type: AuditEvent["type"]) => (msg: MessageEvent<string>) => {
      const event = parseEvent(type, msg);
      if (!event || event.seq <= lastSeq) return; // malformed or already seen (replay overlap)
      lastSeq = event.seq;
      handlers.onEvent(event);
      if (TERMINAL_AUDIT_EVENT_TYPES.includes(event.type)) stop();
    };
    for (const type of AUDIT_EVENT_TYPES) es.addEventListener(type, onMessage(type) as EventListener);

    es.onerror = (err) => {
      if (closed) return;
      // Take over reconnecting so we control the resume point and the failure budget.
      es.close();
      source = null;
      failures += 1;
      handlers.onError?.(err);
      if (failures >= MAX_STREAM_FAILURES) {
        void poll();
      } else {
        timer = setTimeout(connect, RECONNECT_DELAY_MS);
      }
    };
  };

  connect();
  return stop;
}

/** Accepts either a full AuditEvent in `data` or just the payload (type/id from the frame). */
function parseEvent(type: AuditEvent["type"], msg: MessageEvent<string>): AuditEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(msg.data);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.seq === "number" && typeof obj.type === "string") {
    return {
      seq: obj.seq,
      type: obj.type as AuditEvent["type"],
      at: typeof obj.at === "string" ? obj.at : new Date().toISOString(),
      payload: typeof obj.payload === "object" && obj.payload !== null ? (obj.payload as Record<string, unknown>) : {},
    };
  }
  const seq = Number(msg.lastEventId);
  if (!Number.isFinite(seq) || seq <= 0) return null;
  return { seq, type, at: new Date().toISOString(), payload: obj };
}
