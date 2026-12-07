// Checks the server's AI switch BEFORE calling an AI route, so a server with AI off does not fill the browser console
// with 503s. Uses the existing GET /remediation/status (aiPatchesEnabled = FEATURE_AI_ENABLED), which always answers 200
// and is cached. If that status cannot be read (403, network), the real call goes ahead and the server decides.
import type { QueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";
import { featureOffError } from "@/lib/feature-off";
import { statusKey } from "@/lib/remediation/api";
import type { RemediationStatusDto } from "@/lib/remediation/types";

/** Throws a local 503 ai_disabled (no network call to the AI route) when the server reports AI off. */
export async function assertAiEnabled(qc: QueryClient, signal?: AbortSignal): Promise<void> {
  let status: RemediationStatusDto | undefined;
  try {
    status = await qc.fetchQuery({
      queryKey: statusKey,
      queryFn: ({ signal: s }) => apiFetch<RemediationStatusDto>("/remediation/status", { signal: s ?? signal }),
      staleTime: 30_000,
    });
  } catch {
    return;
  }
  if (status && status.aiPatchesEnabled === false) throw featureOffError("ai_disabled");
}
