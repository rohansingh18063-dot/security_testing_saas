import type { PublicIncident, PublicStatusDto, ComponentState, IncidentState, StatusImpact } from "@audit/shared";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/v1";

const IMPACTS: readonly string[] = ["maintenance", "degraded", "partial_outage", "major_outage"];
const STATES: readonly string[] = ["investigating", "identified", "monitoring", "resolved"];

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const isoOrNull = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

function parseIncident(raw: unknown): PublicIncident | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!IMPACTS.includes(r.impact as string) || !STATES.includes(r.status as string)) return null;
  const startedAt = isoOrNull(r.startedAt);
  if (!startedAt) return null;
  const updates = Array.isArray(r.updates) ? r.updates : [];
  return {
    id: str(r.id, 64),
    title: str(r.title, 140),
    impact: r.impact as StatusImpact,
    status: r.status as IncidentState,
    componentKeys: Array.isArray(r.componentKeys) ? r.componentKeys.map((k) => str(k, 40)).slice(0, 10) : [],
    startedAt,
    resolvedAt: isoOrNull(r.resolvedAt),
    updates: updates
      .filter((u): u is Record<string, unknown> => !!u && typeof u === "object" && STATES.includes((u as { status?: string }).status as string))
      .map((u) => ({ status: u.status as IncidentState, body: str(u.body, 2000), postedAt: isoOrNull(u.postedAt) ?? startedAt })),
  };
}

/**
 * Validates the API response instead of trusting it: the page renders only strings of bounded length as TEXT.
 * Returns null on any failure; the page then shows an honest "could not load" state (never "all operational").
 */
export function parseStatus(raw: unknown): PublicStatusDto | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.components) || !Array.isArray(r.openIncidents) || !Array.isArray(r.recentIncidents)) return null;
  const generatedAt = isoOrNull(r.generatedAt);
  if (!generatedAt) return null;
  const components = r.components
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .filter((c) => c.state === "operational" || IMPACTS.includes(c.state as string))
    .map((c) => ({
      key: str(c.key, 40),
      name: str(c.name, 80),
      description: str(c.description, 300),
      state: c.state as ComponentState,
    }));
  const incidents = (xs: unknown[]) => xs.map(parseIncident).filter((i): i is PublicIncident => i !== null);
  return { generatedAt, components, openIncidents: incidents(r.openIncidents), recentIncidents: incidents(r.recentIncidents) };
}

export async function loadStatus(): Promise<PublicStatusDto | null> {
  try {
    const res = await fetch(`${API_BASE}/public/status`, {
      next: { revalidate: 15 },
      signal: AbortSignal.timeout(4000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    return parseStatus(await res.json());
  } catch {
    return null;
  }
}

/** UTC text, no locale dependence (server and browser render the same string). */
export function formatUtc(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export const STATE_LABEL: Record<ComponentState, string> = {
  operational: "No incident posted",
  maintenance: "Planned maintenance",
  degraded: "Degraded performance",
  partial_outage: "Partial outage",
  major_outage: "Major outage",
};

export const INCIDENT_LABEL: Record<IncidentState, string> = {
  investigating: "Investigating",
  identified: "Cause identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};
