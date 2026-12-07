"use client";

import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { toCreateRequest } from "@/lib/advisory/evidence-rules";
import { useAddEvidence, useAdvisoryOverview, useWithdrawEvidence } from "@/lib/advisory/advisory-api";
import type { EvidenceModuleId } from "@/lib/advisory/types";
import { Disclaimer } from "./AdvisoryBanner";
import { EvidenceChecklist } from "./EvidenceChecklist";
import { PrivacySignals } from "./PrivacySignals";

/** Shared body of the backup (module 17) and privacy (module 18) pages: the checklist comes from the overview. */
export function EvidenceBody({ moduleId, projectId }: { moduleId: EvidenceModuleId; projectId: string }) {
  const overview = useAdvisoryOverview(projectId);
  const add = useAddEvidence(projectId);
  const withdraw = useWithdrawEvidence(projectId);
  if (overview.isPending) return <div role="status" aria-label="Loading evidence" className="h-32 animate-pulse rounded-xl bg-slate-100" />;
  if (overview.error) return <ErrorNotice title="Could not load evidence" error={overview.error} onRetry={() => void overview.refetch()} />;
  const o = overview.data;
  const slots = o.checklist.filter((s) => s.moduleId === moduleId);
  return (
    <div className="space-y-6">
      <Disclaimer text={moduleId === "17" ? o.disclaimers.backup : o.disclaimers.privacy} />
      {moduleId === "18" ? <Disclaimer text={o.disclaimers.attestation} /> : null}
      <EvidenceChecklist
        slots={slots}
        busy={add.isPending || withdraw.isPending}
        error={add.error ?? withdraw.error}
        onAdd={async (itemKey, values) => {
          await add.mutateAsync(toCreateRequest(projectId, itemKey, values));
        }}
        onWithdraw={(item) => withdraw.mutate(item.id)}
      />
      {moduleId === "18" ? <PrivacySignals signals={o.privacySignals} disclaimer={o.disclaimers.inventory} /> : null}
    </div>
  );
}
