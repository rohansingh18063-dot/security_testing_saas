"use client";

import type { AuditPlan } from "@audit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { planAudit } from "@/lib/audit-plan-api";
import { useWizard } from "./WizardProvider";
import { toPlanRequest } from "./wizard-state";

/**
 * The server-computed plan for the wizard's current choices. Always re-fetched on mount
 * (staleTime 0) so policy or detection changes since the last step are reflected.
 */
export function usePlan(): UseQueryResult<AuditPlan> {
  const { state } = useWizard();
  const req = toPlanRequest(state);
  return useQuery({
    queryKey: ["audit-plan", req?.projectId, req?.snapshotId, req?.profile, req?.modules] as const,
    queryFn: ({ signal }) => planAudit(req!, signal),
    enabled: req !== null,
    staleTime: 0,
    gcTime: 0,
  });
}
