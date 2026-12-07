// Test-only builders for LiveRunResultDto (the staged 5b contract). Not imported by any page.
import type { LiveRunResultDto } from "./types";

export const run = (over: Partial<LiveRunResultDto> = {}): LiveRunResultDto => ({
  id: "r1",
  tool: "lighthouse",
  status: "completed",
  reasonCode: null,
  host: "www.example.com",
  environment: { runner: "audit-worker container", toolVersion: "12.0.0", throttlingMethod: "provided", formFactor: "mobile" },
  measuredAt: "2026-12-01T10:00:00.000Z",
  requestsMade: 20,
  measurements: [{ basis: "measured", metric: "lcp_ms", value: 1800, unit: "ms" }],
  estimates: [],
  pages: [],
  load: null,
  ...over,
});
