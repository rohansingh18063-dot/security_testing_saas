"use client";

import { PageHeader } from "@/components/PageHeader";
import { WhatIsThisPage } from "@/components/WhatIsThisPage";
import { AdvisoryBanner } from "@/components/advisory/AdvisoryBanner";
import { EvidenceBody } from "@/components/advisory/EvidencePage";
import { ProjectGate } from "@/components/advisory/ProjectGate";

export default function BackupEvidencePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        module="architecture"
        title="Backup evidence"
        trail={[{ label: "Advisory", href: "/advisory" }, { label: "Backup evidence" }]}
      />
      <WhatIsThisPage>
        <p>
          We cannot see your backups from your code. This checklist is where you record evidence yourself: for example where backups are
          stored, how often they run, and when you last tested a restore.
        </p>
        <p className="mt-2">We do not verify what you write. Expired or withdrawn evidence is not counted.</p>
      </WhatIsThisPage>
      <AdvisoryBanner />
      <ProjectGate pickerId="backup-project">{(projectId) => <EvidenceBody moduleId="17" projectId={projectId} />}</ProjectGate>
    </div>
  );
}
